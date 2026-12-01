export type PickupPointType = "SERVICE_POINT" | "PARCEL_LOCKER";
export type PickupPointStatus = "ACTIVE" | "SUSPENDED" | "CLOSED";
export type PickupPointCapability = "DROP_OFF" | "COLLECTION";
export type PickupPointShipmentSize = "TINY" | "SMALL" | "MEDIUM" | "AVERAGE" | "BIG";
export type DayOfWeek = "MONDAY" | "TUESDAY" | "WEDNESDAY" | "THURSDAY" | "FRIDAY" | "SATURDAY" | "SUNDAY";
export type DayAvailability = "CLOSED" | "ALL_DAY" | "INTERVALS";

export type OpeningInterval = {startMinute: number; endMinute: number};

export type OpeningDay = {dayOfWeek: DayOfWeek; availability: DayAvailability; intervals: OpeningInterval[]};

export type PickupPoint = {
    pickupPointId: {value: string};
    code: string;
    name: string;
    type: PickupPointType;
    status: PickupPointStatus;
    capabilities: PickupPointCapability[];
    address: {
        countryCode: string;
        postalCode: string;
        city: string;
        street: string;
        buildingNumber: string;
        unitNumber?: string | null;
    };
    coordinates?: {latitude: number; longitude: number} | null;
    department?: {code?: string | null} | null;
    availability?: {selectable: boolean; reasonCodes?: string[] | null; isOpenNow?: boolean | null} | null;
    contact?: {telephoneNumber?: string | null; email?: string | null} | null;
    accessInstructions?: string | null;
    openingSchedule?: {
        timeZone: string;
        mode: "ALWAYS_OPEN" | "WEEKLY";
        days: OpeningDay[];
        exceptions?: {date: string; availability: DayAvailability; intervals: OpeningInterval[]}[] | null;
    } | null;
    servicePolicy?: {allowedShipmentSizes: PickupPointShipmentSize[]; acceptsDangerousGoods: boolean} | null;
    statusReason?: string | null;
};

export type PickupPointPage = {
    items: PickupPoint[];
    page: number;
    size: number;
    totalElements: number;
    totalPages: number;
};

export const PICKUP_POINT_TYPE_LABELS: Record<PickupPointType, string> = {
    SERVICE_POINT: "Punkt obsługi",
    PARCEL_LOCKER: "Paczkomat",
};

export const PICKUP_POINT_STATUS_LABELS: Record<PickupPointStatus, string> = {
    ACTIVE: "Aktywny",
    SUSPENDED: "Wstrzymany",
    CLOSED: "Zamknięty",
};

export const SHIPMENT_SIZE_LABELS: Record<PickupPointShipmentSize, string> = {
    TINY: "XS",
    SMALL: "S",
    MEDIUM: "M",
    AVERAGE: "L",
    BIG: "XL",
};

const DAY_ORDER: DayOfWeek[] = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];

export const DAY_LABELS: Record<DayOfWeek, string> = {
    MONDAY: "Pon",
    TUESDAY: "Wt",
    WEDNESDAY: "Śr",
    THURSDAY: "Czw",
    FRIDAY: "Pt",
    SATURDAY: "Sob",
    SUNDAY: "Nd",
};

export const pickupPointId = (point: PickupPoint) => point.pickupPointId.value;

export const pickupPointAddress = (point: PickupPoint) => {
    const {street, buildingNumber, unitNumber, postalCode, city} = point.address;
    const building = unitNumber ? `${buildingNumber}/${unitNumber}` : buildingNumber;
    return `${street} ${building}, ${postalCode} ${city}`.trim();
};

const pad = (value: number) => String(value).padStart(2, "0");

export const formatMinute = (minute: number) => `${pad(Math.floor(minute / 60) % 24)}:${pad(minute % 60)}`;

export const formatIntervals = (availability: DayAvailability, intervals: OpeningInterval[]) => {
    if (availability === "ALL_DAY") {
        return "Całą dobę";
    }
    if (availability === "CLOSED" || !intervals.length) {
        return "Nieczynne";
    }
    return intervals.map((interval) => `${formatMinute(interval.startMinute)}–${formatMinute(interval.endMinute)}`).join(", ");
};

// One row per weekday, in Monday-first order; days missing from the schedule count as closed.
export const weeklyHours = (point: PickupPoint): {day: DayOfWeek; label: string; hours: string}[] => {
    const schedule = point.openingSchedule;
    if (!schedule) {
        return [];
    }
    if (schedule.mode === "ALWAYS_OPEN") {
        return DAY_ORDER.map((day) => ({day, label: DAY_LABELS[day], hours: "Całą dobę"}));
    }
    return DAY_ORDER.map((day) => {
        const entry = schedule.days.find((candidate) => candidate.dayOfWeek === day);
        return {
            day,
            label: DAY_LABELS[day],
            hours: entry ? formatIntervals(entry.availability, entry.intervals) : "Nieczynne",
        };
    });
};

export type PickupPointTone = "success" | "warning" | "danger" | "neutral";

export const pickupPointState = (point: PickupPoint): {label: string; tone: PickupPointTone} => {
    if (point.status !== "ACTIVE") {
        return {label: PICKUP_POINT_STATUS_LABELS[point.status], tone: point.status === "CLOSED" ? "danger" : "warning"};
    }
    if (point.availability?.isOpenNow === true) {
        return {label: "Otwarte teraz", tone: "success"};
    }
    if (point.availability?.isOpenNow === false) {
        return {label: "Teraz zamknięte", tone: "neutral"};
    }
    return {label: PICKUP_POINT_STATUS_LABELS.ACTIVE, tone: "success"};
};

export const acceptsCollection = (point: PickupPoint) => point.capabilities.includes("COLLECTION");

export const pickupPointsQuery = (query: string, collectionOnly: boolean, size = 50, page = 0) => {
    // Built by hand: URLSearchParams in React Native does not implement every method.
    const params: [string, string][] = [["status", "ACTIVE"], ["size", String(size)]];
    if (page > 0) { params.push(["page", String(page)]); }
    if (query.trim()) {
        params.push(["query", query.trim()]);
    }
    if (collectionOnly) {
        params.push(["capability", "COLLECTION"]);
    }
    return params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&");
};

export const loadAllPickupPoints = async (client: {pickupPoints(query: string, collectionOnly: boolean, page: number): Promise<PickupPointPage>}, query: string, collectionOnly: boolean,
                                        onPage?: (loaded: number, total: number) => void) => {
    const points = new Map<string, PickupPoint>();
    for (let page = 0; ; page++) {
        const result = await client.pickupPoints(query, collectionOnly, page);
        const previousSize = points.size;
        for (const point of result.items) { points.set(pickupPointId(point), point); }
        onPage?.(points.size, result.totalElements);
        if (page > 0 && result.items.length && points.size === previousSize) { throw new Error("Serwer powtarza stronę punktów. Ponów pobranie pełnej listy."); }
        if (page + 1 >= result.totalPages) { break; }
        if (!result.items.length) { throw new Error("Nie odczytano pełnej listy punktów. Ponów pobranie."); }
    }
    return [...points.values()];
};

export type PointCoordinates = {latitude: number; longitude: number};
const validCoordinates = (value: PointCoordinates | null | undefined): value is PointCoordinates => Boolean(value
    && Number.isFinite(value.latitude) && Number.isFinite(value.longitude) && Math.abs(value.latitude) <= 90 && Math.abs(value.longitude) <= 180);

export const pointDistanceMeters = (origin: PointCoordinates, destination: PointCoordinates | null | undefined): number | null => {
    if (!validCoordinates(origin) || !validCoordinates(destination)) { return null; }
    const radians = Math.PI / 180;
    const latitude = (destination.latitude - origin.latitude) * radians;
    const longitude = (destination.longitude - origin.longitude) * radians;
    const square = Math.sin(latitude / 2) ** 2 + Math.cos(origin.latitude * radians) * Math.cos(destination.latitude * radians) * Math.sin(longitude / 2) ** 2;
    return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, square))));
};

export const nearbyPickupPoints = (points: PickupPoint[], origin: PointCoordinates, openOnly: boolean) => {
    const candidates = points.filter((point) => point.status === "ACTIVE" && (!openOnly || point.availability?.isOpenNow === true));
    const nearby = candidates.flatMap((point) => {
        const distanceMeters = pointDistanceMeters(origin, point.coordinates);
        return distanceMeters === null ? [] : [{point, distanceMeters}];
    }).sort((a, b) => a.distanceMeters - b.distanceMeters || a.point.code.localeCompare(b.point.code));
    return {nearby, withoutCoordinates: candidates.length - nearby.length};
};

export const formatPointDistance = (meters: number) => meters < 1000 ? `${Math.round(meters)} m`
    : `${(meters / 1000).toLocaleString("pl-PL", {maximumFractionDigits: 1})} km`;

export const pickupPointNavigationUrl = (point: PickupPoint, platform: string) => {
    const coordinates = point.coordinates;
    const target = encodeURIComponent(validCoordinates(coordinates) ? `${coordinates.latitude},${coordinates.longitude}`
        : `${pickupPointAddress(point)}, ${point.address.countryCode}`);
    return platform === "ios" ? `https://maps.apple.com/directions?destination=${target}&mode=driving`
        : `https://www.google.com/maps/dir/?api=1&destination=${target}&travelmode=driving`;
};

export const pickupPointTodayIndex = (point: PickupPoint, now = new Date()): number | null => {
    try {
        const weekday = new Intl.DateTimeFormat("en-GB", {timeZone: point.openingSchedule?.timeZone, weekday: "short"}).format(now);
        const index = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(weekday);
        return index < 0 ? null : index;
    } catch { return null; }
};

export const pickupPointTodayHours = (point: PickupPoint, now = new Date()): {date: string; hours: string; exception: boolean} | null => {
    const schedule = point.openingSchedule;
    if (!schedule) { return null; }
    const dayIndex = pickupPointTodayIndex(point, now);
    if (dayIndex === null) { return null; }
    try {
        const parts = new Intl.DateTimeFormat("en-GB", {timeZone: schedule.timeZone, year: "numeric", month: "2-digit", day: "2-digit"}).formatToParts(now);
        const part = (type: string) => parts.find((value) => value.type === type)?.value || "";
        const date = `${part("year")}-${part("month")}-${part("day")}`;
        const exception = schedule.exceptions?.find((entry) => entry.date === date);
        if (exception) { return {date, hours: formatIntervals(exception.availability, exception.intervals), exception: true}; }
        if (schedule.mode === "ALWAYS_OPEN") { return {date, hours: "Całą dobę", exception: false}; }
        const day = schedule.days.find((entry) => entry.dayOfWeek === DAY_ORDER[dayIndex]);
        return {date, hours: day ? formatIntervals(day.availability, day.intervals) : "Nieczynne", exception: false};
    } catch { return null; }
};

export const readFavoritePointIds = (value: unknown): string[] => Array.isArray(value) && value.every((id) => typeof id === "string")
    ? [...new Set(value.map((id: string) => id.trim()).filter(Boolean))] : [];
export const toggleFavoritePoint = (ids: string[], pointId: string): string[] => {
    const id = pointId.trim();
    return !id ? [...ids] : ids.includes(id) ? ids.filter((existing) => existing !== id) : [...ids, id];
};

export type PickupPointCache = {query: string; collectionOnly: boolean; savedAt: string; points: PickupPoint[]};
export const readPickupPointCache = (value: unknown, now = new Date()): PickupPointCache | null => {
    if (!value || typeof value !== "object") { return null; }
    const cache = value as PickupPointCache;
    if (typeof cache.query !== "string" || typeof cache.collectionOnly !== "boolean" || typeof cache.savedAt !== "string" || !Array.isArray(cache.points)) { return null; }
    const saved = new Date(cache.savedAt);
    if (!Number.isFinite(saved.getTime()) || saved.getTime() > now.getTime() || saved.toDateString() !== now.toDateString()) { return null; }
    const points: PickupPoint[] = [];
    for (const point of cache.points) {
        if (!point || typeof point.pickupPointId?.value !== "string" || !point.pickupPointId.value
            || typeof point.code !== "string" || !point.code || typeof point.name !== "string"
            || !["SERVICE_POINT", "PARCEL_LOCKER"].includes(point.type) || !["ACTIVE", "SUSPENDED", "CLOSED"].includes(point.status)
            || !Array.isArray(point.capabilities) || !point.capabilities.every((capability) => capability === "COLLECTION" || capability === "DROP_OFF")
            || !point.address || ![point.address.countryCode, point.address.postalCode, point.address.city, point.address.street, point.address.buildingNumber].every((part) => typeof part === "string")
            || (point.address.unitNumber != null && typeof point.address.unitNumber !== "string")
            || (point.accessInstructions != null && typeof point.accessInstructions !== "string")
            || (point.contact?.telephoneNumber != null && typeof point.contact.telephoneNumber !== "string")) { return null; }
        points.push({
            pickupPointId: {value: point.pickupPointId.value}, code: point.code, name: point.name, type: point.type, status: point.status,
            capabilities: [...point.capabilities], address: {...point.address},
            coordinates: validCoordinates(point.coordinates) ? {...point.coordinates} : null,
            contact: {telephoneNumber: point.contact?.telephoneNumber || null}, accessInstructions: point.accessInstructions || null,
            openingSchedule: null, availability: null,
        });
    }
    return {query: cache.query, collectionOnly: cache.collectionOnly, savedAt: cache.savedAt, points};
};
export const pickupPointCacheKey = (serverUrl: string, userId: number | string) => `terminal.pickup-points-cache.${JSON.stringify([serverUrl, userId])}`;
