import type {ShipmentLookupDetails} from "./shipmentLookup";
import type {PickupPoint} from "./pickupPoints";
import type {RouteParcel} from "./route";

export type DeliveryLifecycleStatus = "CREATED" | "MODIFIED" | "CANCELED" | "COMPLETED";
export type DeliveryStepOutcome = "IN_PROGRESS" | "SUCCEEDED" | "FAILED";

export type DeliveryStep = {
    stepNumber: number;
    attemptedAt: string | null;
    outcome: DeliveryStepOutcome | null;
    deliveryStatus: string | null;
    userId: string | null;
    signatureId?: string | null;
    comment: string | null;
    failureReason: string | null;
};

export type Delivery = {
    id: string;
    targetType: "SHIPMENT" | "PALLET";
    targetId: string;
    shipmentId: string | null;
    type: "OUTBOUND" | "RETURN";
    deliveryStatus: string | null;
    lifecycleStatus: DeliveryLifecycleStatus;
    method: "COURIER" | "PICKUP_POINT" | "LOCKER" | null;
    deliveryPickupPointId?: string | null;
    supplierId: string | null;
    signatureRequired: boolean | null;
    instructions: string | null;
    createdAt: string;
    plannedAt: string | null;
    deliveredAt: string | null;
    attemptLimit: number;
    steps: DeliveryStep[];
};

export type DeliverySignature = {signerName: string; signedAt: string; signatureMethod: string; signature?: string | null; documentReference?: string | null};
export const SIGNATURE_METHOD_LABELS: Record<string, string> = {DIGITAL: "Cyfrowy", HANDWRITTEN: "Odręczny", BIOMETRIC: "Biometryczny", NONE: "Brak"};

export type ShipmentSummary = {trackingNumber: string; recipient: string | null; address: string | null; customerReference?: string | null};

// Statuses a courier may record directly; delivery, rejection and absence go through the scanner process.
export const ATTEMPT_STATUSES = [
    {status: "DELIVERY", label: "W drodze", description: "Zabrana na trasę, doręczenie w toku"},
    {status: "UNAVAILABLE", label: "Odbiorca niedostępny", description: "Nie da się doręczyć — np. brak dostępu do adresu"},
] as const;

export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number]["status"];

export const DELIVERY_STATUS_LABELS: Record<string, string> = {
    DEPOT: "W oddziale",
    CLIENT: "U klienta",
    DELIVERY: "W doręczeniu",
    SENDER: "U nadawcy",
    LOST: "Zagubiona",
    UNKNOWN: "Nieznany",
    DELIVERED: "Doręczona",
    REJECTED: "Odmowa",
    RETURN: "Zwrot",
    UNAVAILABLE: "Odbiorca niedostępny",
};

export const DELIVERY_METHOD_LABELS: Record<string, string> = {
    COURIER: "Kurier",
    PICKUP_POINT: "Punkt odbioru",
    LOCKER: "Paczkomat",
};

export const LIFECYCLE_LABELS: Record<DeliveryLifecycleStatus, string> = {
    CREATED: "Nowa",
    MODIFIED: "W realizacji",
    CANCELED: "Anulowana",
    COMPLETED: "Zakończona",
};

export const statusLabel = (status: string | null | undefined) =>
    status ? DELIVERY_STATUS_LABELS[status] || status : "Brak statusu";

export const isOpen = (delivery: Delivery) =>
    delivery.lifecycleStatus !== "CANCELED" && delivery.lifecycleStatus !== "COMPLETED"
    && delivery.deliveryStatus !== "DELIVERED";

export type DeliveryTab = "OPEN" | "DONE";

export const deliveriesForPickupPoint = (deliveries: Delivery[], pointId: string) => deliveries
    .filter((delivery) => delivery.deliveryPickupPointId === pointId && (delivery.method === "PICKUP_POINT" || delivery.method === "LOCKER"));

const plannedOrCreated = (delivery: Delivery) => delivery.plannedAt || delivery.createdAt;

// Open deliveries: planned ones first by planned time, then the rest oldest first; done: newest first.
export const deliveriesForTab = (deliveries: Delivery[], tab: DeliveryTab) => {
    if (tab === "OPEN") {
        return deliveries.filter(isOpen).sort((left, right) => {
            if (Boolean(left.plannedAt) !== Boolean(right.plannedAt)) {
                return left.plannedAt ? -1 : 1;
            }
            return plannedOrCreated(left).localeCompare(plannedOrCreated(right));
        });
    }
    return deliveries.filter((delivery) => !isOpen(delivery))
        .sort((left, right) => (right.deliveredAt || right.createdAt).localeCompare(left.deliveredAt || left.createdAt));
};

export const failedAttempts = (delivery: Delivery) => delivery.steps.filter((step) => step.outcome === "FAILED").length;

export const attemptsLabel = (delivery: Delivery) => {
    const failed = failedAttempts(delivery);
    if (!failed) {
        return null;
    }
    return delivery.attemptLimit > 0 ? `Nieudane próby: ${failed}/${delivery.attemptLimit}` : `Nieudane próby: ${failed}`;
};

export const latestStep = (delivery: Delivery): DeliveryStep | null =>
    delivery.steps.reduce<DeliveryStep | null>((latest, step) => (!latest || step.stepNumber > latest.stepNumber ? step : latest), null);

export type DeliveryTone = "success" | "warning" | "danger" | "info" | "neutral";

export const deliveryTone = (delivery: Delivery): DeliveryTone => {
    if (delivery.lifecycleStatus === "CANCELED") {
        return "neutral";
    }
    if (delivery.deliveryStatus === "DELIVERED" || delivery.lifecycleStatus === "COMPLETED") {
        return "success";
    }
    if (delivery.deliveryStatus === "REJECTED" || delivery.deliveryStatus === "LOST") {
        return "danger";
    }
    if (failedAttempts(delivery) || delivery.deliveryStatus === "UNAVAILABLE") {
        return "warning";
    }
    return "info";
};

export const isOverdue = (delivery: Delivery, now: Date = new Date()) =>
    isOpen(delivery) && Boolean(delivery.plannedAt) && new Date(delivery.plannedAt as string).getTime() < now.getTime();

export const DELIVERY_FILTERS = [
    {value: "ALL", label: "Wszystkie"}, {value: "ATTENTION", label: "Wymaga uwagi"}, {value: "TODAY", label: "Termin dziś"},
    {value: "OVERDUE", label: "Po terminie"}, {value: "FAILED", label: "Nieudane próby"},
    {value: "RETURN", label: "Zwroty"}, {value: "PICKUP_POINT", label: "Punkty i paczkomaty"},
    {value: "PALLET", label: "Palety"},
] as const;
export type DeliveryFilter = (typeof DELIVERY_FILTERS)[number]["value"];
export type DeliveryListDetails = ShipmentSummary & {issue: string | null};

export const deliveryAttention = (delivery: Delivery, issue: string | null = null, now = new Date()) => {
    const reasons: string[] = [];
    let priority = 0;
    if (!isOpen(delivery)) { return {reasons, priority}; }
    if (delivery.deliveryStatus === "LOST") { reasons.push("Paczka oznaczona jako zagubiona"); priority += 100; }
    const failed = failedAttempts(delivery);
    if (delivery.attemptLimit > 0 && failed >= delivery.attemptLimit) {
        reasons.push(`Osiągnięto limit prób (${failed}/${delivery.attemptLimit})`); priority += 80;
    } else if (failed) { reasons.push(`Nieudane próby: ${failed}`); priority += 20; }
    if (delivery.deliveryStatus === "REJECTED") { reasons.push("Odmowa odbioru"); priority += 60; }
    if (delivery.deliveryStatus === "UNAVAILABLE") { reasons.push("Odbiorca niedostępny"); priority += 30; }
    if (issue) { reasons.push(issue); priority += 40; }
    if (isOverdue(delivery, now)) { reasons.push("Przekroczony planowany termin"); priority += 10; }
    return {reasons, priority};
};

const searchText = (value: string) => value.toLocaleLowerCase("pl-PL").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");

export const filterDeliveries = (deliveries: Delivery[], details: Record<string, ShipmentSummary & {issue?: string | null}>,
                                 tab: DeliveryTab, filter: DeliveryFilter, query: string, now = new Date()): Delivery[] => {
    const terms = searchText(query.trim()).split(/\s+/).filter(Boolean);
    return deliveriesForTab(deliveries, tab).filter((delivery) => {
        if (filter === "ATTENTION" && !deliveryAttention(delivery, details[delivery.id]?.issue, now).reasons.length) { return false; }
        if (filter === "TODAY") {
            const planned = delivery.plannedAt ? new Date(delivery.plannedAt) : null;
            if (!planned || planned.getFullYear() !== now.getFullYear() || planned.getMonth() !== now.getMonth()
                || planned.getDate() !== now.getDate()) { return false; }
        }
        if (filter === "OVERDUE" && !isOverdue(delivery, now)) { return false; }
        if (filter === "FAILED" && !failedAttempts(delivery)) { return false; }
        if (filter === "RETURN" && delivery.type !== "RETURN" && delivery.deliveryStatus !== "RETURN") { return false; }
        if (filter === "PICKUP_POINT" && delivery.method !== "PICKUP_POINT" && delivery.method !== "LOCKER") { return false; }
        if (filter === "PALLET" && delivery.targetType !== "PALLET") { return false; }
        const summary = details[delivery.id];
        const text = searchText([delivery.id, delivery.targetId, summary?.trackingNumber, summary?.recipient, summary?.address, summary?.customerReference,
            delivery.instructions, statusLabel(delivery.deliveryStatus)].filter(Boolean).join(" "));
        return terms.every((term) => text.includes(term));
    }).sort((left, right) => filter === "ATTENTION"
        ? deliveryAttention(right, details[right.id]?.issue, now).priority - deliveryAttention(left, details[left.id]?.issue, now).priority : 0);
};

export type LoadParcel = ShipmentSummary & {deliveryId: string};
export type LoadManifest = {supplierId: number | string; parcels: LoadParcel[]};
export type LoadManifestCache = {manifest: LoadManifest; savedAt: string};
export type LoadScanStatus = "MATCHED" | "FOREIGN" | "UNASSIGNED" | "UNEXPECTED" | "UNKNOWN" | "ERROR";
export type LoadScan = {code: string; status: LoadScanStatus; message: string};

export const readLoadCheckCodes = (value: unknown): string[] => {
    if (!Array.isArray(value) || !value.every((code) => typeof code === "string")) {
        throw new Error("Zapisana lista skanów jest nieczytelna. Nie nadpisano jej nową kontrolą.");
    }
    return [...new Set(value.map((code: string) => code.trim().replace(/\s+/g, "").toUpperCase()).filter(Boolean))];
};

export const readLoadManifestCache = (value: unknown, now = new Date()): LoadManifestCache | null => {
    if (!value || typeof value !== "object") {
        return null;
    }
    const cache = value as LoadManifestCache;
    if (typeof cache.savedAt !== "string") {
        return null;
    }
    const savedAt = new Date(cache.savedAt);
    if (savedAt.getFullYear() !== now.getFullYear()
        || savedAt.getMonth() !== now.getMonth() || savedAt.getDate() !== now.getDate()
        || savedAt.getTime() > now.getTime() || !cache.manifest
        || !["string", "number"].includes(typeof cache.manifest.supplierId)
        || !Array.isArray(cache.manifest.parcels)
        || !cache.manifest.parcels.every((parcel) => parcel && typeof parcel.deliveryId === "string"
            && parcel.deliveryId.length > 0 && typeof parcel.trackingNumber === "string" && parcel.trackingNumber.length > 0
            && (parcel.recipient === null || typeof parcel.recipient === "string")
            && (parcel.address === null || typeof parcel.address === "string"))) {
        return null;
    }
    return cache;
};

export const checkCachedLoadScan = (manifest: LoadManifest, code: string): LoadScan =>
    manifest.parcels.some((parcel) => parcel.trackingNumber === code)
        ? {code, status: "MATCHED", message: "Paczka zgodna z zapisaną listą — potwierdź przypisanie online przed wyjazdem"}
        : {code, status: "ERROR", message: "Paczka spoza zapisanej listy — wymaga sprawdzenia online"};

type LoadCheckClient = {
    myConfiguration(): Promise<{supplierId: number | string}>;
    supplierDeliveries(supplierId: number | string, limit: number, offset: number): Promise<Delivery[]>;
    shipmentById(shipmentId: string): Promise<ShipmentLookupDetails>;
    delivery(deliveryId: string): Promise<Delivery>;
    deliveryByTrackingNumber(trackingNumber: string): Promise<Delivery>;
};

export const loadAssignedDeliveries = async (client: Pick<LoadCheckClient, "myConfiguration" | "supplierDeliveries">, onPage?: (count: number) => void) => {
    const {supplierId} = await client.myConfiguration();
    const deliveries = new Map<string, Delivery>();
    const pageSize = 100;
    for (let offset = 0; ; offset += pageSize) {
        const page = await client.supplierDeliveries(supplierId, pageSize, offset);
        const previousSize = deliveries.size;
        for (const delivery of page) {
            deliveries.set(delivery.id, delivery);
        }
        onPage?.(deliveries.size);
        if (page.length < pageSize) {
            break;
        }
        if (deliveries.size === previousSize) {
            throw new Error("Serwer powtarza stronę dostaw. Nie można potwierdzić pełnej listy.");
        }
    }
    return {supplierId, deliveries: [...deliveries.values()].filter((delivery) => String(delivery.supplierId) === String(supplierId))};
};

export const loadOpenAssignedDeliveries = async (client: Pick<LoadCheckClient, "myConfiguration" | "supplierDeliveries">) => {
    const result = await loadAssignedDeliveries(client);
    return {...result, deliveries: result.deliveries.filter(isOpen)};
};

const assignedParcelDeliveries = async (client: Pick<LoadCheckClient, "myConfiguration" | "supplierDeliveries">) => {
    const {supplierId, deliveries} = await loadOpenAssignedDeliveries(client);
    return {supplierId, deliveries: deliveries.filter((delivery) => delivery.targetType === "SHIPMENT" && delivery.shipmentId)};
};

export const loadManifest = async (client: LoadCheckClient): Promise<LoadManifest> => {
    const {supplierId, deliveries} = await assignedParcelDeliveries(client);
    const shipments = new Map<string, string>();
    for (const delivery of deliveries) {
        if (!shipments.has(delivery.shipmentId!)) {
            shipments.set(delivery.shipmentId!, delivery.id);
        }
    }
    const parcels: LoadParcel[] = [];
    const ids = [...shipments];
    for (let index = 0; index < ids.length; index += 10) {
        const batch = await Promise.all(ids.slice(index, index + 10).map(async ([shipmentId, deliveryId]) => {
            const {shipment} = await client.shipmentById(shipmentId);
            const recipient = shipment.recipient;
            return {
                deliveryId,
                trackingNumber: shipment.trackingNumber.value.trim().replace(/\s+/g, "").toUpperCase(),
                recipient: [recipient.firstName, recipient.lastName].filter(Boolean).join(" ") || null,
                address: [recipient.street, recipient.postalCode, recipient.city].filter(Boolean).join(", ") || null,
            };
        }));
        parcels.push(...batch);
    }
    return {supplierId, parcels: [...new Map(parcels.map((parcel) => [parcel.trackingNumber, parcel])).values()]};
};

type DeliveryDestinationClient = Pick<LoadCheckClient, "shipmentById"> & {pickupPoint(id: string): Promise<PickupPoint>};

export const loadDeliveryRouteParcel = async (client: DeliveryDestinationClient, delivery: Delivery): Promise<RouteParcel> => {
    const parcel: RouteParcel = {
        deliveryId: delivery.id, trackingNumber: `Przesyłka ${delivery.shipmentId}`, recipient: null, telephoneNumber: null,
        destination: null, coordinates: null, plannedAt: delivery.plannedAt, instructions: delivery.instructions,
        deliveryStatus: delivery.deliveryStatus, issue: null,
        deliveryPickupPointId: delivery.type !== "RETURN" && (delivery.method === "PICKUP_POINT" || delivery.method === "LOCKER")
            ? delivery.deliveryPickupPointId || null : null,
    };
    try {
        if (!delivery.shipmentId) { throw new Error("Brak identyfikatora przesyłki"); }
        const {shipment} = await client.shipmentById(delivery.shipmentId);
        parcel.trackingNumber = shipment.trackingNumber.value;
        parcel.customerReference = shipment.customerReference || null;
        if (delivery.type === "RETURN") {
            // shortcut: enable navigation for legacy RETURN deliveries when the API supplies an explicit destination.
            parcel.issue = "Docelowy adres zwrotu nie jest potwierdzony — uzgodnij cel z dyspozytorem";
            return parcel;
        }
        if (delivery.method === "PICKUP_POINT" || delivery.method === "LOCKER") {
            const pointId = delivery.deliveryPickupPointId;
            if (!pointId) {
                parcel.issue = "Nie wskazano docelowego punktu odbioru";
                return parcel;
            }
            const point = await client.pickupPoint(pointId);
            const address = point.address;
            parcel.recipient = `${point.name} (${point.code})`;
            parcel.telephoneNumber = point.contact?.telephoneNumber || null;
            parcel.destination = {...address, street: [address.street, `${address.buildingNumber}${address.unitNumber ? `/${address.unitNumber}` : ""}`].filter(Boolean).join(" ")};
            parcel.coordinates = point.coordinates || null;
            parcel.instructions = [delivery.instructions, point.accessInstructions].filter(Boolean).join("\n") || null;
            parcel.issue = point.status !== "ACTIVE" ? "Punkt odbioru jest nieaktywny — sprawdź dostawę" : null;
        } else if (delivery.method === "COURIER") {
            const recipient = shipment.recipient;
            parcel.recipient = [recipient.firstName, recipient.lastName].filter(Boolean).join(" ") || null;
            parcel.telephoneNumber = recipient.telephoneNumber;
            parcel.destination = {...recipient, countryCode: recipient.countryCode || null};
            if (!recipient.street?.trim() || !recipient.city?.trim()) {
                parcel.issue = "Niepełny adres odbiorcy — sprawdź dostawę";
            }
        } else {
            parcel.issue = "Nie określono sposobu doręczenia — sprawdź dostawę";
        }
    } catch (exception) {
        parcel.issue = `Nie udało się pobrać celu dostawy: ${(exception as Error).message}`;
    }
    return parcel;
};

export const loadCourierRoute = async (client: Pick<LoadCheckClient, "myConfiguration" | "supplierDeliveries"> & DeliveryDestinationClient): Promise<RouteParcel[]> => {
    const {deliveries} = await assignedParcelDeliveries(client);
    const shipments = new Map<string, Promise<ShipmentLookupDetails>>();
    const points = new Map<string, Promise<PickupPoint>>();
    const cached: DeliveryDestinationClient = {
        shipmentById: (id) => {
            if (!shipments.has(id)) { shipments.set(id, client.shipmentById(id)); }
            return shipments.get(id)!;
        },
        pickupPoint: (id) => {
            if (!points.has(id)) { points.set(id, client.pickupPoint(id)); }
            return points.get(id)!;
        },
    };
    const parcels: RouteParcel[] = [];
    const sorted = deliveriesForTab(deliveries, "OPEN");
    for (let index = 0; index < sorted.length; index += 10) {
        parcels.push(...await Promise.all(sorted.slice(index, index + 10).map((delivery) => loadDeliveryRouteParcel(cached, delivery))));
    }
    return parcels;
};

export const checkLoadScan = async (client: LoadCheckClient, manifest: LoadManifest, code: string,
                                    verifyAssignment = false): Promise<LoadScan> => {
    const expected = manifest.parcels.find((parcel) => parcel.trackingNumber === code);
    if (expected && !verifyAssignment) {
        return {code, status: "MATCHED", message: "Paczka zgodna z listą załadunku"};
    }
    const delivery = expected ? await client.delivery(expected.deliveryId) : await client.deliveryByTrackingNumber(code);
    if (!isOpen(delivery)) {
        return {code, status: "UNEXPECTED", message: "Dostawa zakończona lub anulowana — nie należy do załadunku"};
    }
    if (delivery.supplierId === null) {
        return {code, status: "UNASSIGNED", message: "Paczka nie ma przypisanego kuriera"};
    }
    if (String(delivery.supplierId) !== String(manifest.supplierId)) {
        return {code, status: "FOREIGN", message: `Paczka innego kuriera (ID: ${delivery.supplierId})`};
    }
    if (expected) {
        return {code, status: "MATCHED", message: "Przypisanie paczki potwierdzone na serwerze"};
    }
    return {code, status: "UNEXPECTED", message: "Paczka przypisana do Ciebie, ale spoza listy — odśwież dostawy"};
};

export const loadCheckSummary = (manifest: LoadManifest, scans: LoadScan[]) => {
    const scanned = new Set(scans.filter((scan) => scan.status === "MATCHED").map((scan) => scan.code));
    const expected = new Set(manifest.parcels.map((parcel) => parcel.trackingNumber));
    const missing = manifest.parcels.filter((parcel) => !scanned.has(parcel.trackingNumber));
    const unexpected = scans.filter((scan) => scan.status !== "MATCHED" || !expected.has(scan.code));
    return {
        missing,
        unexpected,
        loaded: manifest.parcels.length - missing.length,
        ready: manifest.parcels.length > 0 && missing.length === 0 && unexpected.length === 0,
    };
};

export const filterLoadCheckLists = (manifest: LoadManifest, scans: LoadScan[], query: string) => {
    const terms = searchText(query.trim()).split(/\s+/).filter(Boolean);
    const matches = (values: (string | null | undefined)[]) => {
        const text = searchText(values.filter(Boolean).join(" "));
        return terms.every((term) => text.includes(term));
    };
    const summary = loadCheckSummary(manifest, scans);
    const unexpectedCodes = new Set(summary.unexpected.map((scan) => scan.code));
    return {
        missing: summary.missing.filter((parcel) => matches([parcel.trackingNumber, parcel.recipient, parcel.address])),
        unexpected: summary.unexpected.filter((scan) => matches([scan.code, scan.message])),
        matched: scans.filter((scan) => scan.status === "MATCHED" && !unexpectedCodes.has(scan.code) && matches([scan.code])),
    };
};

export const loadCheckReport = (manifest: LoadManifest, scans: LoadScan[], context: {cached: boolean; loadedAt: string; verifiedAt: string | null}, now = new Date()) => {
    const summary = loadCheckSummary(manifest, scans);
    const confirmed = summary.ready && !context.cached && context.verifiedAt;
    return [
        "Manager Terminal — kontrola załadunku", `Utworzono: ${now.toLocaleString("pl-PL")}`,
        `Kurier ID: ${manifest.supplierId}`, `Lista z: ${context.loadedAt}${context.cached ? " (kopia offline)" : ""}`,
        `Potwierdzenie online: ${confirmed || "brak aktualnego potwierdzenia"}`,
        `Zeskanowano zgodnych: ${summary.loaded}/${manifest.parcels.length}`,
        `Brakujące: ${summary.missing.length}`, ...summary.missing.map((parcel) => `- ${parcel.trackingNumber}`),
        `Niezgodności i niewyjaśnione skany: ${summary.unexpected.length}`,
        ...summary.unexpected.map((scan) => `- ${scan.code}: ${scan.message.replace(/\s+/g, " ")}`),
        "Raport porównania; nie stanowi zgody na wyjazd.",
    ].join("\n");
};

export const deliveryAttentionReport = (deliveries: Delivery[], details: Record<string, DeliveryListDetails>, now = new Date()) => [
    "Manager Terminal — dostawy wymagające uwagi", `Utworzono: ${now.toLocaleString("pl-PL")}`,
    ...deliveries.flatMap((delivery) => {
        const attention = deliveryAttention(delivery, details[delivery.id]?.issue, now);
        return attention.reasons.length ? [
            `${details[delivery.id]?.trackingNumber || delivery.targetId} — dostawa ${delivery.id}`,
            ...attention.reasons.map((reason) => `- ${reason.replace(/\s+/g, " ")}`),
        ] : [];
    }), "Zestawienie wybranych dostaw z aktualnego widoku. Statusy pozostają bez zmian.",
].join("\n");

export const deliveryListReport = (deliveries: Delivery[], details: Record<string, DeliveryListDetails>, context: {tab: DeliveryTab; filter: DeliveryFilter; total: number}, now = new Date()) => [
    "Manager Terminal — lista wybranych dostaw", `Utworzono: ${now.toLocaleString("pl-PL")}`,
    `Zakładka: ${context.tab === "OPEN" ? "Do zrobienia" : "Zakończone"}`,
    `Filtr: ${DELIVERY_FILTERS.find((filter) => filter.value === context.filter)?.label || context.filter}`,
    `Pozycji: ${deliveries.length}/${context.total} w zakresie listy`,
    ...deliveries.flatMap((delivery) => [
        `${details[delivery.id]?.trackingNumber || delivery.targetId} — ${statusLabel(delivery.deliveryStatus)}`,
        `Dostawa: ${delivery.id}${delivery.type === "RETURN" ? " · Zwrot" : ""}`,
        ...(details[delivery.id]?.customerReference ? [`Referencja: ${details[delivery.id].customerReference}`] : []),
        `Plan: ${delivery.plannedAt && Number.isFinite(Date.parse(delivery.plannedAt)) ? new Date(delivery.plannedAt).toLocaleString("pl-PL") : "brak terminu"}`,
        ...(details[delivery.id]?.issue ? [`Do sprawdzenia: ${details[delivery.id].issue!.replace(/\s+/g, " ")}`] : []),
    ]),
    "Raport uwzględnia bieżące wyszukiwanie i filtry. Nie zawiera pól odbiorcy ani adresu i nie zmienia statusów dostaw.",
].join("\n");
