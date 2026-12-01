export type RouteAddress = {street: string | null; city: string | null; postalCode: string | null; countryCode: string | null};
export type RouteParcel = {
    deliveryId: string;
    trackingNumber: string;
    recipient: string | null;
    telephoneNumber: string | null;
    destination: RouteAddress | null;
    coordinates: {latitude: number; longitude: number} | null;
    plannedAt: string | null;
    instructions: string | null;
    deliveryStatus: string | null;
    issue: string | null;
    customerReference?: string | null;
    deliveryPickupPointId?: string | null;
};
export type RouteStop = {id: string; address: string | null; navigationTarget: string | null; parcels: RouteParcel[]};
export type RouteCache = {parcels: RouteParcel[]; savedAt: string};

const nullableString = (value: unknown) => value === null || typeof value === "string";

export const readRouteCache = (value: unknown, now = new Date()): RouteCache | null => {
    if (!value || typeof value !== "object") {
        return null;
    }
    const cache = value as RouteCache;
    if (typeof cache.savedAt !== "string") {
        return null;
    }
    const saved = new Date(cache.savedAt);
    if (saved.getFullYear() !== now.getFullYear() || saved.getMonth() !== now.getMonth()
        || saved.getDate() !== now.getDate() || saved.getTime() > now.getTime() || !Array.isArray(cache.parcels)
        || !cache.parcels.every((parcel) => parcel && typeof parcel.deliveryId === "string" && parcel.deliveryId.length > 0
            && typeof parcel.trackingNumber === "string" && parcel.trackingNumber.length > 0
            && [parcel.recipient, parcel.telephoneNumber, parcel.plannedAt, parcel.instructions, parcel.deliveryStatus, parcel.issue].every(nullableString)
            && (parcel.customerReference === undefined || nullableString(parcel.customerReference))
            && (parcel.deliveryPickupPointId === undefined || nullableString(parcel.deliveryPickupPointId))
            && (parcel.destination === null || (typeof parcel.destination === "object" && parcel.destination
                && [parcel.destination.street, parcel.destination.city, parcel.destination.postalCode, parcel.destination.countryCode].every(nullableString))))) {
        return null;
    }
    return {...cache, parcels: cache.parcels.map((parcel) => ({...parcel, coordinates: coordinateTarget(parcel.coordinates) ? parcel.coordinates : null}))};
};

const normalizeAddressPart = (value: string | null) => (value || "").normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pl-PL");

const completeAddress = (address: RouteAddress | null) => Boolean(address?.street?.trim() && address.city?.trim());

const coordinateTarget = (coordinates: RouteParcel["coordinates"]) => coordinates
    && Number.isFinite(coordinates.latitude) && Number.isFinite(coordinates.longitude)
    && Math.abs(coordinates.latitude) <= 90 && Math.abs(coordinates.longitude) <= 180
    ? `${coordinates.latitude},${coordinates.longitude}` : null;

export const routeAddress = (address: RouteAddress | null): string | null => {
    if (!address) {
        return null;
    }
    return [address.street?.trim(), [address.postalCode?.trim(), address.city?.trim()].filter(Boolean).join(" "), address.countryCode?.trim()]
        .filter(Boolean).join(", ") || null;
};

export const readRouteOrder = (value: unknown): string[] => Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0))] : [];

export const groupRouteStops = (parcels: RouteParcel[], savedOrder: string[] = []): RouteStop[] => {
    const grouped = new Map<string, RouteStop>();
    const seen = new Set<string>();
    for (const parcel of parcels) {
        if (seen.has(parcel.deliveryId)) {
            continue;
        }
        seen.add(parcel.deliveryId);
        const coordinates = coordinateTarget(parcel.coordinates);
        const address = routeAddress(parcel.destination);
        const validAddress = completeAddress(parcel.destination);
        const id = validAddress ? `address:${JSON.stringify([
            parcel.destination!.countryCode, parcel.destination!.postalCode, parcel.destination!.city, parcel.destination!.street,
        ].map(normalizeAddressPart))}` : coordinates ? `coordinates:${coordinates}` : `delivery:${parcel.deliveryId}`;
        const stop = grouped.get(id);
        if (stop) {
            stop.parcels.push(parcel);
        } else {
            grouped.set(id, {id, address, navigationTarget: coordinates || (validAddress ? address : null), parcels: [parcel]});
        }
    }
    const stops = [...grouped.values()];
    const positions = new Map(readRouteOrder(savedOrder).map((id, index) => [id, index]));
    return stops.sort((left, right) => (positions.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (positions.get(right.id) ?? Number.MAX_SAFE_INTEGER));
};

export const moveRouteStop = (stops: RouteStop[], id: string, direction: -1 | 1): RouteStop[] => {
    const next = [...stops];
    const index = next.findIndex((stop) => stop.id === id);
    const target = index + direction;
    if (index >= 0 && target >= 0 && target < next.length) {
        [next[index], next[target]] = [next[target], next[index]];
    }
    return next;
};

export const moveRouteStopToEdge = (stops: RouteStop[], id: string, edge: "FIRST" | "LAST"): RouteStop[] => {
    const selected = stops.find((stop) => stop.id === id);
    if (!selected) { return [...stops]; }
    const remaining = stops.filter((stop) => stop.id !== id);
    return edge === "FIRST" ? [selected, ...remaining] : [...remaining, selected];
};

export const filterRouteStops = (stops: RouteStop[], query: string): RouteStop[] => {
    const normalize = (text: string) => text.toLocaleLowerCase("pl-PL").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
    const terms = normalize(query.trim()).split(/\s+/).filter(Boolean);
    if (!terms.length) { return stops; }
    return stops.filter((stop) => {
        const text = normalize([stop.address, ...stop.parcels.flatMap((parcel) => [
            parcel.deliveryId, parcel.trackingNumber, parcel.customerReference, parcel.recipient,
        ])].filter(Boolean).join(" "));
        return terms.every((term) => text.includes(term));
    });
};

export const routeStopPickupPoints = (stop: RouteStop): {id: string; name: string | null}[] => {
    const points = new Map<string, {id: string; name: string | null}>();
    for (const parcel of stop.parcels) {
        const id = parcel.deliveryPickupPointId;
        if (id && !points.has(id)) { points.set(id, {id, name: parcel.recipient}); }
    }
    return [...points.values()];
};

export const routeNavigationUrl = (stop: RouteStop, platform: string): string | null => {
    if (!stop.navigationTarget) {
        return null;
    }
    const target = encodeURIComponent(stop.navigationTarget);
    return platform === "ios" ? `https://maps.apple.com/directions?destination=${target}&mode=driving`
        : `https://www.google.com/maps/dir/?api=1&destination=${target}&travelmode=driving`;
};

export const deliveryVisitReport = (parcel: RouteParcel, generatedAt = new Date().toISOString()): string => [
    "Karta wizyty — Manager Terminal", `Przygotowano: ${generatedAt}`,
    `Paczka: ${parcel.trackingNumber}`, `Odbiorca lub punkt: ${parcel.recipient || "Brak danych"}`,
    `Cel dostawy: ${routeAddress(parcel.destination) || "Brak potwierdzonego adresu"}`,
    `Telefon do celu dostawy: ${parcel.telephoneNumber || "Brak danych"}`,
    ...(parcel.plannedAt ? [`Planowany termin: ${parcel.plannedAt}`] : []),
    ...(parcel.customerReference ? [`Referencja: ${parcel.customerReference}`] : []),
    ...(parcel.instructions ? [`Instrukcje dostawy: ${parcel.instructions}`] : []),
    ...(parcel.issue ? [`UWAGA — sprawdź cel: ${parcel.issue}`] : []),
    "Karta nie potwierdza doręczenia. Wskazówki zapisane prywatnie na terminalu nie są częścią karty.",
].join("\n");

export const ROUTE_AGENDA_FILTERS = [
    {value: "ALL", label: "Cała trasa"}, {value: "OVERDUE", label: "Po terminie"},
    {value: "NEXT_HOUR", label: "Do 60 minut"}, {value: "TODAY", label: "Termin dziś"},
    {value: "ATTENTION", label: "Wymaga uwagi"}, {value: "NO_TIME", label: "Bez terminu"},
    {value: "INVALID_TIME", label: "Termin do sprawdzenia"}, {value: "PICKUP_POINT", label: "Punkty i paczkomaty"},
] as const;
export type RouteAgendaFilter = (typeof ROUTE_AGENDA_FILTERS)[number]["value"];

export const routePlannedTime = (value: string | null): number | null => {
    if (!value) { return null; }
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
    if (!match) { return null; }
    const [, year, month, day, hour, minute, second = "00", fraction = "", zone = ""] = match;
    const calendar = new Date(0);
    calendar.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
    if (calendar.getUTCFullYear() !== Number(year) || calendar.getUTCMonth() !== Number(month) - 1 || calendar.getUTCDate() !== Number(day)
        || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59
        || (zone && zone !== "Z" && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59))) { return null; }
    const timestamp = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}.${fraction.slice(0, 3).padEnd(3, "0")}${zone}`);
    if (!Number.isFinite(timestamp)) { return null; }
    if (!zone) {
        const local = new Date(timestamp);
        if (local.getFullYear() !== Number(year) || local.getMonth() !== Number(month) - 1 || local.getDate() !== Number(day)
            || local.getHours() !== Number(hour) || local.getMinutes() !== Number(minute) || local.getSeconds() !== Number(second)) { return null; }
    }
    return timestamp;
};

export type RouteStopAgenda = {
    earliestPlannedAt: string | null; earliestTime: number | null;
    overdue: number; nextHour: number; today: number; attention: number; noTime: number; invalidTime: number; pickupPoint: number;
};
export const routeStopAgenda = (stop: RouteStop, now = new Date()): RouteStopAgenda => {
    const summary: RouteStopAgenda = {earliestPlannedAt: null, earliestTime: null, overdue: 0, nextHour: 0, today: 0, attention: 0, noTime: 0, invalidTime: 0, pickupPoint: 0};
    const current = now.getTime();
    for (const parcel of stop.parcels) {
        const planned = routePlannedTime(parcel.plannedAt);
        const invalid = Boolean(parcel.plannedAt) && planned === null;
        if (!parcel.plannedAt) { summary.noTime++; }
        if (invalid) { summary.invalidTime++; }
        if (planned !== null) {
            if (summary.earliestTime === null || planned < summary.earliestTime) { summary.earliestTime = planned; summary.earliestPlannedAt = parcel.plannedAt; }
            if (planned < current) { summary.overdue++; }
            else if (planned <= current + 60 * 60 * 1000) { summary.nextHour++; }
            const date = new Date(planned);
            if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()) { summary.today++; }
        }
        if (parcel.deliveryPickupPointId?.trim()) { summary.pickupPoint++; }
        if (parcel.issue?.trim() || !stop.navigationTarget || invalid || ["UNAVAILABLE", "REJECTED", "LOST", "UNKNOWN"].includes(parcel.deliveryStatus || "")) { summary.attention++; }
    }
    return summary;
};
const agendaCount = (summary: RouteStopAgenda, filter: Exclude<RouteAgendaFilter, "ALL">): number => ({
    OVERDUE: summary.overdue, NEXT_HOUR: summary.nextHour, TODAY: summary.today, ATTENTION: summary.attention,
    NO_TIME: summary.noTime, INVALID_TIME: summary.invalidTime, PICKUP_POINT: summary.pickupPoint,
})[filter];
export const filterRouteAgenda = (stops: RouteStop[], filter: RouteAgendaFilter, now = new Date()): RouteStop[] =>
    filter === "ALL" ? stops : stops.filter((stop) => agendaCount(routeStopAgenda(stop, now), filter) > 0);
export const routeAgendaCounts = (stops: RouteStop[], now = new Date()): Record<RouteAgendaFilter, number> => {
    const counts: Record<RouteAgendaFilter, number> = {ALL: stops.length, OVERDUE: 0, NEXT_HOUR: 0, TODAY: 0, ATTENTION: 0, NO_TIME: 0, INVALID_TIME: 0, PICKUP_POINT: 0};
    for (const stop of stops) {
        const summary = routeStopAgenda(stop, now);
        for (const {value} of ROUTE_AGENDA_FILTERS) { if (value !== "ALL" && agendaCount(summary, value) > 0) { counts[value]++; } }
    }
    return counts;
};
export const routeOrderByPlannedTime = (stops: RouteStop[]): RouteStop[] => stops
    .map((stop, index) => ({stop, index, time: routeStopAgenda(stop).earliestTime ?? Number.POSITIVE_INFINITY}))
    .sort((left, right) => (left.time === right.time ? left.index - right.index : left.time - right.time))
    .map((entry) => entry.stop);

export const routePlanReport = (stops: RouteStop[], meta: {totalStops: number; filter: RouteAgendaFilter; query: string; sourceReadAt: string | null; cached: boolean; evaluatedAt: string; timeZone: string}): string => [
    "Plan wybranych przystanków — Manager Terminal",
    `Przeliczono terminy: ${meta.evaluatedAt}`, `Strefa telefonu: ${meta.timeZone}`,
    `Źródło: ${meta.cached ? "zapisana trasa offline" : "odczyt online"} · ${meta.sourceReadAt || "brak daty odczytu"}`,
    `Filtr: ${ROUTE_AGENDA_FILTERS.find((entry) => entry.value === meta.filter)?.label || meta.filter}`,
    `Wyszukiwanie: ${meta.query.trim() || "brak"}`, `Wybrane przystanki: ${stops.length}/${meta.totalStops}`,
    `Dostawy na wybranych przystankach: ${stops.reduce((sum, stop) => sum + stop.parcels.length, 0)}`,
    "Raport zawiera całe wybrane przystanki, także paczki niespełniające filtra terminu.",
    "Kolejność dotyczy tego widoku. Numery w aplikacji odnoszą się do pełnej trasy.",
    "Terminy bez oznaczenia strefy są interpretowane według czasu telefonu. To nie jest prognoza czasu dojazdu.",
    ...stops.flatMap((stop, index) => [
        "", `${index + 1}. ${stop.address || "Adres wymaga sprawdzenia"}`,
        ...stop.parcels.flatMap((parcel) => [
            `  Paczka: ${parcel.trackingNumber} · Dostawa: ${parcel.deliveryId}`,
            `  Odbiorca lub punkt: ${parcel.recipient || "Brak danych"}`,
            `  Plan: ${parcel.plannedAt ? routePlannedTime(parcel.plannedAt) === null ? `Termin do sprawdzenia (${parcel.plannedAt})` : parcel.plannedAt : "Brak terminu"}`,
            `  Status: ${parcel.deliveryStatus || "Brak danych"}`,
            ...(parcel.issue ? [`  UWAGA: ${parcel.issue}`] : []),
        ]),
    ]),
    "", "Raport nie potwierdza doręczenia ani aktualności zapisanej trasy. Prywatne wskazówki do adresów pozostają poza raportem.",
].join("\n");

export type CourierPostalArea = {name: string | null; country: string | null; city: string | null; postalCodes: string[]};
export type RoutePostalMatch = "MATCH" | "OUTSIDE_LIST" | "NO_POSTAL_CODE" | "NO_AREA";
export type RoutePostalCheck = {parcel: RouteParcel; match: RoutePostalMatch};

export const loadOwnPostalArea = async (client: {
    myConfiguration(): Promise<Pick<import("./supplierConfiguration").SupplierConfiguration, "supplierId" | "supplierCode">>;
    supplierProfile(code: string): Promise<import("./vehicle").SupplierProfile>;
}, requireCurrent?: () => void): Promise<CourierPostalArea | null> => {
    const configuration = await client.myConfiguration();
    requireCurrent?.();
    const id = String(configuration.supplierId);
    if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n
        || typeof configuration.supplierId === "number" && !Number.isSafeInteger(configuration.supplierId)
        || typeof configuration.supplierCode !== "string" || !configuration.supplierCode.trim()) {
        throw new Error("Nie odczytano przypisania konta do kuriera.");
    }
    const profile = await client.supplierProfile(configuration.supplierCode);
    requireCurrent?.();
    if (!profile || String(profile.supplierId) !== id || profile.supplierCode?.value !== configuration.supplierCode
        || typeof profile.supplierId === "number" && !Number.isSafeInteger(profile.supplierId)) {
        throw new Error("Odczytany rejon nie należy do bieżącego kuriera.");
    }
    const area = profile.deliveryArea;
    if (area == null) { return null; }
    if (![area.areaName, area.country, area.city].every((value) => value == null || typeof value === "string")
        || area.postalCodes !== null && (!Array.isArray(area.postalCodes) || !area.postalCodes.every((code) => typeof code === "string" && Boolean(code.trim())))) {
        throw new Error("Nie odczytano listy kodów przypisanych do rejonu.");
    }
    return {name: area.areaName || null, country: area.country || null, city: area.city || null,
        postalCodes: [...new Set(area.postalCodes || [])].sort((left, right) => left.localeCompare(right))};
};

export const checkRoutePostalCodes = (parcels: RouteParcel[], area: CourierPostalArea | null): RoutePostalCheck[] => {
    const codes = new Set(area?.postalCodes || []);
    const seen = new Set<string>();
    return parcels.filter((parcel) => {
        if (seen.has(parcel.deliveryId)) { return false; }
        seen.add(parcel.deliveryId); return true;
    }).map((parcel) => {
        // Match the backend DeliveryArea.coversPostalCode exact membership; do not infer ranges or countries.
        const code = parcel.destination?.postalCode;
        return {parcel, match: !codes.size ? "NO_AREA" : !code?.trim() ? "NO_POSTAL_CODE" : codes.has(code) ? "MATCH" : "OUTSIDE_LIST"};
    });
};
