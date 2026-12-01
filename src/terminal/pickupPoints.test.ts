import assert from "node:assert/strict";
import {test} from "node:test";
import {
    formatIntervals,
    formatMinute,
    pickupPointAddress,
    pickupPointState,
    pickupPointsQuery,
    loadAllPickupPoints,
    pointDistanceMeters,
    nearbyPickupPoints,
    formatPointDistance,
    pickupPointNavigationUrl,
    pickupPointTodayIndex,
    pickupPointTodayHours,
    readFavoritePointIds,
    toggleFavoritePoint,
    pickupPointCacheKey,
    readPickupPointCache,
    weeklyHours,
} from "./pickupPoints.ts";
import type {PickupPoint} from "./pickupPoints.ts";

const point = (overrides: Partial<PickupPoint> = {}): PickupPoint => ({
    pickupPointId: {value: "1b4c0f3a-0000-4000-8000-000000000001"},
    code: "KT-001",
    name: "Kiosk Mariacka",
    type: "SERVICE_POINT",
    status: "ACTIVE",
    capabilities: ["DROP_OFF", "COLLECTION"],
    address: {countryCode: "PL", postalCode: "40-001", city: "Katowice", street: "Mariacka", buildingNumber: "1", unitNumber: null},
    openingSchedule: {
        timeZone: "Europe/Warsaw",
        mode: "WEEKLY",
        days: [
            {dayOfWeek: "MONDAY", availability: "INTERVALS", intervals: [{startMinute: 480, endMinute: 720}, {startMinute: 780, endMinute: 1080}]},
            {dayOfWeek: "SATURDAY", availability: "ALL_DAY", intervals: []},
            {dayOfWeek: "SUNDAY", availability: "CLOSED", intervals: []},
        ],
        exceptions: [],
    },
    ...overrides,
});

test("formats minutes of day", () => {
    assert.equal(formatMinute(0), "00:00");
    assert.equal(formatMinute(545), "09:05");
    assert.equal(formatMinute(1440), "00:00");
});

test("formats opening intervals", () => {
    assert.equal(formatIntervals("ALL_DAY", []), "Całą dobę");
    assert.equal(formatIntervals("CLOSED", [{startMinute: 1, endMinute: 2}]), "Nieczynne");
    assert.equal(formatIntervals("INTERVALS", [{startMinute: 480, endMinute: 960}]), "08:00–16:00");
});

test("builds Monday-first weekly hours with missing days closed", () => {
    const hours = weeklyHours(point());
    assert.equal(hours.length, 7);
    assert.deepEqual(hours[0], {day: "MONDAY", label: "Pon", hours: "08:00–12:00, 13:00–18:00"});
    assert.equal(hours[1].hours, "Nieczynne");
    assert.equal(hours[5].hours, "Całą dobę");
    assert.equal(hours[6].hours, "Nieczynne");
    assert.ok(weeklyHours(point({openingSchedule: {timeZone: "UTC", mode: "ALWAYS_OPEN", days: []}}))
        .every((row) => row.hours === "Całą dobę"));
    assert.deepEqual(weeklyHours(point({openingSchedule: null})), []);
});

test("formats address with unit number", () => {
    assert.equal(pickupPointAddress(point()), "Mariacka 1, 40-001 Katowice");
    assert.equal(pickupPointAddress(point({address: {...point().address, unitNumber: "4"}})), "Mariacka 1/4, 40-001 Katowice");
});

test("describes point state from status and opening", () => {
    assert.deepEqual(pickupPointState(point({availability: {selectable: true, isOpenNow: true}})), {label: "Otwarte teraz", tone: "success"});
    assert.deepEqual(pickupPointState(point({availability: {selectable: true, isOpenNow: false}})), {label: "Teraz zamknięte", tone: "neutral"});
    assert.equal(pickupPointState(point({status: "SUSPENDED"})).tone, "warning");
    assert.equal(pickupPointState(point({status: "CLOSED"})).tone, "danger");
});

test("builds search query for active points", () => {
    assert.equal(pickupPointsQuery(" Katowice ", true), "status=ACTIVE&size=50&query=Katowice&capability=COLLECTION");
    assert.equal(pickupPointsQuery("", false, 20), "status=ACTIVE&size=20");
    assert.equal(pickupPointsQuery("", true, 50, 2), "status=ACTIVE&size=50&page=2&capability=COLLECTION");
});

test("loads all point pages before returning a complete proximity candidate list", async () => {
    const pages: number[] = [];
    const progress: number[][] = [];
    const result = await loadAllPickupPoints({pickupPoints: async (query, collectionOnly, page) => {
        assert.equal(query, "Kraków"); assert.equal(collectionOnly, true); pages.push(page);
        return {items: [point({pickupPointId: {value: String(page)}})], page, size: 1, totalElements: 3, totalPages: 3};
    }}, "Kraków", true, (loaded, total) => progress.push([loaded, total]));
    assert.deepEqual(pages, [0, 1, 2]);
    assert.equal(result.length, 3);
    assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]]);
});
test("rejects repeated, missing and failed pages instead of presenting a partial nearby list", async () => {
    await assert.rejects(loadAllPickupPoints({pickupPoints: async () => ({items: [point()], page: 0, size: 1, totalElements: 3, totalPages: 3})}, "", true), /powtarza/);
    await assert.rejects(loadAllPickupPoints({pickupPoints: async () => ({items: [], page: 0, size: 1, totalElements: 3, totalPages: 3})}, "", true), /pełnej/);
    await assert.rejects(loadAllPickupPoints({pickupPoints: async (_query, _only, page) => {
        if (page) { throw new Error("Network"); }
        return {items: [point()], page: 0, size: 1, totalElements: 3, totalPages: 3};
    }}, "", true), /Network/);
});
test("measures straight-line distances across zero coordinates and the date line", () => {
    assert.equal(pointDistanceMeters({latitude: 0, longitude: 0}, {latitude: 0, longitude: 0}), 0);
    assert.ok(Math.abs(pointDistanceMeters({latitude: 0, longitude: 0}, {latitude: 0, longitude: 1})! - 111194.93) < 1);
    assert.ok(pointDistanceMeters({latitude: 0, longitude: 179.9}, {latitude: 0, longitude: -179.9})! < 23000);
    assert.ok(Number.isFinite(pointDistanceMeters({latitude: 90, longitude: 0}, {latitude: -90, longitude: 180})));
    for (const invalid of [null, undefined, {latitude: 91, longitude: 0}, {latitude: 0, longitude: Infinity}, {latitude: NaN, longitude: 0}]) {
        assert.equal(pointDistanceMeters({latitude: 0, longitude: 0}, invalid), null);
    }
});
test("sorts only located active points and does not assume unknown opening hours are open", () => {
    const located = (id: string, longitude: number, open?: boolean) => point({code: id, pickupPointId: {value: id}, coordinates: {latitude: 0, longitude}, availability: {selectable: true, isOpenNow: open}});
    const rows = [located("far", 2, true), located("close", 0, false), located("unknown", 1), point({coordinates: null}), {...located("closed", 0), status: "CLOSED" as const}];
    const all = nearbyPickupPoints(rows, {latitude: 0, longitude: 0}, false);
    assert.deepEqual(all.nearby.map((row) => row.point.code), ["close", "unknown", "far"]);
    assert.equal(all.withoutCoordinates, 1);
    const open = nearbyPickupPoints(rows, {latitude: 0, longitude: 0}, true);
    assert.deepEqual(open.nearby.map((row) => row.point.code), ["far"]);
    assert.equal(open.withoutCoordinates, 0);
    assert.equal(rows[0].code, "far");
});
test("formats zero, metre and kilometre distances", () => {
    assert.equal(formatPointDistance(0), "0 m");
    assert.equal(formatPointDistance(125), "125 m");
    assert.equal(formatPointDistance(1500), "1,5 km");
});

test("navigates using valid zero coordinates and falls back to the full address for invalid coordinates", () => {
    const zero = pickupPointNavigationUrl(point({coordinates: {latitude: 0, longitude: 0}}), "ios");
    assert.equal(new URL(zero).searchParams.get("destination"), "0,0");
    assert.equal(new URL(zero).hostname, "maps.apple.com");
    const invalid = pickupPointNavigationUrl(point({coordinates: {latitude: 200, longitude: 20}}), "android");
    assert.equal(new URL(invalid).searchParams.get("destination"), "Mariacka 1, 40-001 Katowice, PL");
    assert.equal(new URL(invalid).searchParams.get("travelmode"), "driving");
});
test("highlights the point's current weekday in its own time zone and does not guess invalid zones", () => {
    const now = new Date("2026-11-24T23:30:00Z");
    const schedule = point().openingSchedule!;
    assert.equal(pickupPointTodayIndex(point(), now), 2);
    assert.equal(pickupPointTodayIndex(point({openingSchedule: {...schedule, timeZone: "America/New_York"}}), now), 1);
    assert.equal(pickupPointTodayIndex(point({openingSchedule: {...schedule, timeZone: "Invalid/Zone"}}), now), null);
});

test("restores unique favorite point IDs without retaining point data", () => {
    assert.deepEqual(readFavoritePointIds([" point-1 ", "point-1", "", "point-2"]), ["point-1", "point-2"]);
    for (const invalid of [null, {pointId: "point-1"}, ["point-1", 23]]) { assert.deepEqual(readFavoritePointIds(invalid), []); }
});
test("adds and removes favorite points without mutating the saved list", () => {
    const ids = ["point-1"];
    assert.deepEqual(toggleFavoritePoint(ids, " point-2 "), ["point-1", "point-2"]);
    assert.deepEqual(toggleFavoritePoint(ids, "point-1"), []);
    assert.deepEqual(toggleFavoritePoint(ids, " "), ["point-1"]);
    assert.deepEqual(ids, ["point-1"]);
});

test("today's hours apply calendar exceptions before weekly and always-open schedules", () => {
    const schedule = point().openingSchedule!;
    const now = new Date("2026-11-24T23:30:00Z");
    const excepted = point({openingSchedule: {...schedule, mode: "ALWAYS_OPEN", exceptions: [{date: "2026-11-25", availability: "CLOSED", intervals: []}]}});
    assert.deepEqual(pickupPointTodayHours(excepted, now), {date: "2026-11-25", hours: "Nieczynne", exception: true});
    assert.deepEqual(pickupPointTodayHours(point({openingSchedule: {...schedule, mode: "ALWAYS_OPEN"}}), now), {date: "2026-11-25", hours: "Całą dobę", exception: false});
    const intervals = point({openingSchedule: {...schedule, exceptions: [{date: "2026-11-25", availability: "INTERVALS", intervals: [{startMinute: 600, endMinute: 840}]}]}});
    assert.equal(pickupPointTodayHours(intervals, now)?.hours, "10:00–14:00");
});
test("today's hours respect local weekdays and do not fabricate a schedule for unsupported zones", () => {
    const monday = new Date("2026-11-23T12:00:00Z");
    assert.deepEqual(pickupPointTodayHours(point(), monday), {date: "2026-11-23", hours: "08:00–12:00, 13:00–18:00", exception: false});
    assert.equal(pickupPointTodayHours(point({openingSchedule: null}), monday), null);
    assert.equal(pickupPointTodayHours(point({openingSchedule: {...point().openingSchedule!, timeZone: "Invalid/Zone"}}), monday), null);
});

test("restores today's point addresses and contacts without treating cached opening data as live", () => {
    const now = new Date(2026, 10, 24, 12);
    const snapshot = {query: "Katowice", collectionOnly: true, savedAt: new Date(2026, 10, 24, 8).toISOString(),
        points: [point({availability: {selectable: true, isOpenNow: true}, contact: {telephoneNumber: "+48111222333"}, accessInstructions: "Boczne wejście"})]};
    const result = readPickupPointCache(snapshot, now)!;
    assert.equal(result.points[0].address.city, "Katowice");
    assert.equal(result.points[0].contact?.telephoneNumber, "+48111222333");
    assert.equal(result.points[0].accessInstructions, "Boczne wejście");
    assert.equal(result.points[0].availability, null);
    assert.equal(result.points[0].openingSchedule, null);
    assert.notEqual(result.points[0], snapshot.points[0]);
});
test("rejects expired, future and incomplete point caches while clearing only invalid coordinates", () => {
    const now = new Date(2026, 10, 24, 12);
    const base = {query: "", collectionOnly: false, savedAt: new Date(2026, 10, 24, 8).toISOString(), points: [point()]};
    for (const invalid of [null, {}, {...base, points: [null]}, {...base, points: [{...point(), address: {city: "Only a city"}}]},
        {...base, savedAt: new Date(2026, 10, 23).toISOString()}, {...base, savedAt: new Date(2026, 10, 24, 13).toISOString()}]) {
        assert.equal(readPickupPointCache(invalid, now), null);
    }
    assert.equal(readPickupPointCache({...base, points: [point({coordinates: {latitude: 200, longitude: 0}})]}, now)?.points[0].coordinates, null);
    assert.equal(readPickupPointCache({...base, points: []}, now)?.points.length, 0);
});
test("point cache storage is scoped separately to server and operator", () => {
    assert.notEqual(pickupPointCacheKey("server-1", "1"), pickupPointCacheKey("server-2", "1"));
    assert.notEqual(pickupPointCacheKey("server", "1"), pickupPointCacheKey("server", "10"));
});
