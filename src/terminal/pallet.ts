import type {ShipmentLookupDetails} from "./shipmentLookup";

export type PalletDetails = {
    palletId: string;
    trackingNumber: string;
    palletStatus: string;
    shipmentIds: (number | string)[];
    sealNumber: string | null;
    loadable: boolean;
    loadBlockReason: string | null;
    storageStatus?: string | null;
    grossWeight?: number | string | null; grossWeightUnit?: string | null;
    maxGrossWeight?: number | string | null; maxGrossWeightUnit?: string | null;
    originDepartmentId?: number | string | null; destinationDepartmentId?: number | string | null;
    created?: string | null; modified?: string | null;
    palletType?: string | null; handlingPriority?: string | null; refrigerated?: boolean;
    dimension?: {length: number; width: number; height: number} | null;
    carrier?: {carrierName: string; driverName: string | null; driverPhone: string | null; vehicleRegistrationNumber: string | null; trailerRegistrationNumber: string | null} | null;
};
export type PalletManifest = {pallet: PalletDetails; trackingNumbers: string[]};
export type PalletManifestCache = {manifest: PalletManifest; savedAt: string};

export const readPalletManifestCache = (value: unknown, requestedCode: string, now = new Date()): PalletManifestCache | null => {
    if (!value || typeof value !== "object") { return null; }
    const cache = value as PalletManifestCache;
    if (typeof cache.savedAt !== "string") { return null; }
    const saved = new Date(cache.savedAt);
    const pallet = cache.manifest?.pallet;
    const normalize = (code: string) => code.trim().replace(/\s+/g, "").toUpperCase();
    if (saved.getFullYear() !== now.getFullYear() || saved.getMonth() !== now.getMonth() || saved.getDate() !== now.getDate()
        || saved.getTime() > now.getTime() || !pallet || typeof pallet.palletId !== "string" || !pallet.palletId
        || typeof pallet.trackingNumber !== "string" || !normalize(requestedCode) || normalize(pallet.trackingNumber) !== normalize(requestedCode)
        || typeof pallet.palletStatus !== "string" || !pallet.palletStatus || typeof pallet.loadable !== "boolean"
        || ![pallet.sealNumber, pallet.loadBlockReason].every((text) => text === null || typeof text === "string")
        || !Array.isArray(cache.manifest.trackingNumbers)
        || !cache.manifest.trackingNumbers.every((code) => typeof code === "string" && Boolean(code) && normalize(code) === code)) { return null; }
    try {
        const ids = palletShipmentIds(pallet);
        if (cache.manifest.trackingNumbers.length !== ids.length || new Set(cache.manifest.trackingNumbers).size !== ids.length) { return null; }
        return {savedAt: cache.savedAt, manifest: {
            pallet: {palletId: pallet.palletId, trackingNumber: normalize(pallet.trackingNumber), palletStatus: pallet.palletStatus,
                shipmentIds: ids, sealNumber: pallet.sealNumber, loadable: pallet.loadable, loadBlockReason: pallet.loadBlockReason},
            trackingNumbers: [...cache.manifest.trackingNumbers],
        }};
    } catch { return null; }
};

export type PalletHistoryEntry = {eventType: string; palletStatus: string; occurredAt: string; userId: number | string | null; username: string | null; departmentId: number | string | null; details: string | null};
export type PalletContent = {shipmentId: string; trackingNumber: string | null; error: string | null};
export const PALLET_STATUS_LABELS: Record<string, string> = {
    CREATED: "Utworzona", PREPARING: "W przygotowaniu", NOT_READY: "Niegotowa", READY: "Gotowa",
    LOADED: "Załadowana", IN_TRANSIT: "W transporcie", DELIVERED: "Dostarczona", CANCELLED: "Anulowana",
};
export const PALLET_EVENT_LABELS: Record<string, string> = {
    CREATED: "Utworzono paletę", SHIPMENTS_ADDED: "Dodano paczki", SHIPMENT_REMOVED: "Usunięto paczkę",
    GROSS_WEIGHT_CHANGED: "Zmieniono masę", MAX_WEIGHT_SET: "Ustawiono limit masy", DEPARTMENTS_CHANGED: "Zmieniono oddziały",
    PALLET_UPDATED: "Zmieniono dane palety", CARRIER_ASSIGNED: "Przypisano przewoźnika", STATUS_CHANGED: "Zmieniono status",
    LOADED: "Załadowano", LOADING_REVERTED: "Cofnięto załadunek", UNLOADED: "Rozładowano", CANCELLED: "Anulowano",
};

export const palletShipmentIds = (pallet: PalletDetails): string[] => {
    if (!pallet.palletId || !pallet.trackingNumber || !Array.isArray(pallet.shipmentIds)) {
        throw new Error("Serwer zwrócił niepełną listę zawartości palety.");
    }
    const ids = [...new Set(pallet.shipmentIds.map(String))];
    if (pallet.shipmentIds.some((id) => typeof id === "number" && !Number.isSafeInteger(id))
        || ids.some((id) => !/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n)) {
        throw new Error("Lista palety zawiera nieprawidłowe identyfikatory paczek.");
    }
    return ids;
};

export const loadPalletContents = async (client: {shipmentById(id: string): Promise<ShipmentLookupDetails>}, pallet: PalletDetails): Promise<PalletContent[]> => {
    const ids = palletShipmentIds(pallet);
    const rows: PalletContent[] = [];
    for (let index = 0; index < ids.length; index += 10) {
        rows.push(...await Promise.all(ids.slice(index, index + 10).map(async (id): Promise<PalletContent> => {
            try {
                const result = await client.shipmentById(id);
                const number = result.shipment?.trackingNumber?.value?.trim();
                if (!number) { throw new Error("Nie odczytano numeru paczki"); }
                return {shipmentId: id, trackingNumber: number, error: null};
            } catch (exception) { return {shipmentId: id, trackingNumber: null, error: (exception as Error).message}; }
        })));
    }
    return rows;
};

export const formatPalletWeight = (value: number | string | null | undefined, unit: string | null | undefined): string | null => {
    if (value === null || value === undefined) { return null; }
    const amount = Number(value);
    return Number.isFinite(amount) && amount >= 0 ? `${amount.toLocaleString("pl-PL", {maximumFractionDigits: 3})}${unit ? ` ${unit}` : ""}` : null;
};

export const loadPalletManifest = async (client: {
    palletByTrackingNumber: (code: string) => Promise<PalletDetails>;
    shipmentById: (id: string) => Promise<ShipmentLookupDetails>;
}, code: string): Promise<PalletManifest> => {
    const pallet = await client.palletByTrackingNumber(code);
    const ids = palletShipmentIds(pallet);
    const trackingNumbers: string[] = [];
    for (let index = 0; index < ids.length; index += 10) {
        trackingNumbers.push(...await Promise.all(ids.slice(index, index + 10).map(async (id) => {
            const shipment = await client.shipmentById(id);
            const number = shipment.shipment?.trackingNumber?.value?.trim().replace(/\s+/g, "").toUpperCase();
            if (!number) { throw new Error("Nie udało się odczytać numeru jednej z paczek na palecie."); }
            return number;
        })));
    }
    if (new Set(trackingNumbers).size !== ids.length) {
        throw new Error("Lista palety zawiera powtórzone numery paczek. Sprawdź dane w managerze.");
    }
    return {pallet, trackingNumbers};
};

export type PalletCheckDraft = {palletCode: string; codes: string[]};
export const readPalletCheckDraft = (value: unknown): PalletCheckDraft => {
    if (value === null || value === undefined) { return {palletCode: "", codes: []}; }
    if (!value || typeof value !== "object" || !("palletCode" in value) || typeof value.palletCode !== "string"
        || !("codes" in value) || !Array.isArray(value.codes) || !value.codes.every((code) => typeof code === "string")) {
        throw new Error("Zapisane skany kontroli palety są nieczytelne. Nie nadpisano danych.");
    }
    const normalize = (code: string) => code.trim().replace(/\s+/g, "").toUpperCase();
    const palletCode = normalize(value.palletCode);
    const codes = [...new Set(value.codes.map(normalize).filter(Boolean))];
    if (!palletCode && codes.length) { throw new Error("Nie odczytano numeru palety zapisanych skanów. Nie nadpisano danych."); }
    return {palletCode, codes};
};

export const palletCheckSummary = (manifest: PalletManifest, codes: string[]) => {
    const scanned = new Set(codes);
    const expected = new Set(manifest.trackingNumbers);
    const missing = manifest.trackingNumbers.filter((code) => !scanned.has(code));
    const extra = [...scanned].filter((code) => !expected.has(code));
    return {
        missing, extra, matched: expected.size - missing.length,
        ready: expected.size > 0 && missing.length === 0 && extra.length === 0,
    };
};

export const palletCheckReport = (manifest: PalletManifest, codes: string[], context: {loadedAt: string; verifiedAt: string | null; cached?: boolean}, now = new Date()) => {
    const summary = palletCheckSummary(manifest, codes);
    return [
        "Manager Terminal — kontrola zawartości palety", `Utworzono: ${now.toLocaleString("pl-PL")}`,
        `Paleta: ${manifest.pallet.trackingNumber}`, `Plomba: ${manifest.pallet.sealNumber || "brak"}`,
        `Lista z: ${context.loadedAt}`, `Źródło: ${context.cached ? "zapisana lista offline" : "odczyt serwera"}`,
        `Potwierdzenie online: ${summary.ready && !context.cached && context.verifiedAt || "brak aktualnego potwierdzenia"}`,
        `Zgodne: ${summary.matched}/${manifest.trackingNumbers.length}`,
        `Brakujące: ${summary.missing.length}`, ...summary.missing.map((code) => `- ${code}`),
        `Spoza listy palety: ${summary.extra.length}`, ...summary.extra.map((code) => `- ${code}`),
        `Załadunek: ${manifest.pallet.loadable ? "dozwolony" : `zablokowany (${manifest.pallet.loadBlockReason || "sprawdź stan palety"})`} według ${context.cached ? "zapisanej listy offline" : "pobranych danych"}`,
        "Raport porównania zawartości; nie stanowi zgody na załadunek.",
    ].join("\n");
};
