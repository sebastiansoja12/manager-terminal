import type {ShipmentLookupDetails} from "./shipmentLookup";

export type BatchParcel = {
    code: string; state: "CHECKING" | "FOUND" | "NOT_FOUND" | "ERROR";
    shipmentStatus: string | null; checkedAt: string | null; lastEventAt: string | null;
    departmentCode: string | null; error: string | null; errorStatus: number | null;
};
export const readBatchCodes = (value: unknown): string[] => Array.isArray(value) && value.every((code) => typeof code === "string")
    ? [...new Set(value.map((code: string) => code.trim().replace(/\s+/g, "").toUpperCase()).filter(Boolean))] : [];
export type BatchLookupDraft = {codes: string[]; paused: boolean};
export const readBatchLookupDraft = (value: unknown): BatchLookupDraft => {
    if (Array.isArray(value) && value.every((code) => typeof code === "string")) { return {codes: readBatchCodes(value), paused: false}; }
    if (!value || typeof value !== "object" || !("codes" in value) || !Array.isArray(value.codes)
        || !value.codes.every((code) => typeof code === "string") || !("paused" in value) || typeof value.paused !== "boolean") {
        throw new Error("Zapisana kontrola partii jest nieczytelna. Nie nadpisano jej pustą listą.");
    }
    return {codes: readBatchCodes(value.codes), paused: value.paused};
};
export const planBatchCodePaste = (current: string[], text: string) => {
    const lines = text.split(/\r?\n/).filter((line) => line.trim());
    const codes = readBatchCodes(lines);
    if (codes.length > 500) { throw new Error("Jednorazowo wklej maksymalnie 500 różnych numerów."); }
    const existing = new Set(current);
    const addedCodes = codes.filter((code) => !existing.has(code));
    return {addedCodes, duplicates: lines.length - addedCodes.length};
};
export const pendingBatchParcel = (code: string): BatchParcel => ({code, state: "CHECKING", shipmentStatus: null, checkedAt: null, lastEventAt: null, departmentCode: null, error: null, errorStatus: null});
export const batchCodesToCheck = (rows: BatchParcel[], mode: "ALL" | "RETRY" | "RESUME") => rows.filter((row) => mode === "ALL"
    || row.state === "CHECKING" || row.state === "ERROR" || mode === "RETRY" && row.state === "NOT_FOUND").map((row) => row.code);
export const batchLookupInterruption = (rows: BatchParcel[]): string | null => rows.some((row) => row.errorStatus === 401 || row.errorStatus === 403)
    ? "Sprawdź sesję i uprawnienia. Pozostałe kody zachowano bez odczytu."
    : rows.some((row) => row.errorStatus !== null && [0, 502, 503, 504].includes(row.errorStatus))
        ? "Serwer jest niedostępny. Pozostałe kody zachowano — ponów sprawdzenie po odzyskaniu połączenia." : null;

export const lookupBatchParcels = async (client: {shipmentByTrackingNumber(code: string): Promise<ShipmentLookupDetails>}, codes: string[]): Promise<BatchParcel[]> => {
    const unique = readBatchCodes(codes);
    const rows: BatchParcel[] = [];
    for (let index = 0; index < unique.length; index += 3) {
        rows.push(...await Promise.all(unique.slice(index, index + 3).map(async (code): Promise<BatchParcel> => {
            try {
                const details = await client.shipmentByTrackingNumber(code);
                const status = details.shipment?.shipmentStatus;
                if (!status) { throw new Error("Nie odczytano statusu przesyłki"); }
                const events = details.routeLog?.routeLogRecordDetails?.routeLogRecordDetailSet || [];
                const latest = events.filter((event) => Number.isFinite(Date.parse(event.timestamp)))
                    .sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp))[0];
                return {...pendingBatchParcel(code), state: "FOUND", shipmentStatus: status, checkedAt: new Date().toISOString(),
                    lastEventAt: latest?.timestamp || null, departmentCode: latest?.departmentCode?.value || latest?.depotCode?.value || null};
            } catch (exception) {
                const status = exception && typeof exception === "object" && "status" in exception && typeof exception.status === "number" ? exception.status : null;
                return {...pendingBatchParcel(code), state: status === 404 ? "NOT_FOUND" : "ERROR", errorStatus: status, checkedAt: new Date().toISOString(),
                    error: status === 404 ? "Nie znaleziono przesyłki" : (exception as Error).message};
            }
        })));
        const interruption = batchLookupInterruption(rows);
        if (interruption) {
            rows.push(...unique.slice(index + 3).map((code): BatchParcel => ({...pendingBatchParcel(code), state: "ERROR", error: interruption})));
            break;
        }
    }
    return rows;
};
export const batchLookupSummary = (rows: BatchParcel[]) => {
    const statuses: Record<string, number> = Object.create(null);
    for (const row of rows) { if (row.state === "FOUND" && row.shipmentStatus) { statuses[row.shipmentStatus] = (statuses[row.shipmentStatus] || 0) + 1; } }
    return {statuses, found: rows.filter((row) => row.state === "FOUND").length, notFound: rows.filter((row) => row.state === "NOT_FOUND").length,
        errors: rows.filter((row) => row.state === "ERROR").length, checking: rows.filter((row) => row.state === "CHECKING").length};
};
export type BatchListFilter = {query: string; status: string; department?: string | null};
export const filterBatchParcels = (rows: BatchParcel[], filter: BatchListFilter): BatchParcel[] => {
    const normalize = (text: string) => text.toLocaleLowerCase("pl-PL").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
    const terms = normalize(filter.query.trim()).split(/\s+/).filter(Boolean);
    return rows.filter((row) => {
        if (filter.status !== "ALL" && (filter.status === "ERRORS" ? row.state !== "ERROR" && row.state !== "NOT_FOUND" : row.shipmentStatus !== filter.status)) { return false; }
        if (filter.department !== undefined && (row.departmentCode?.trim() || null) !== filter.department) { return false; }
        const text = normalize([row.code, row.departmentCode, row.error].filter(Boolean).join(" "));
        return terms.every((term) => text.includes(term));
    });
};
export const batchDepartmentCounts = (rows: BatchParcel[]): {code: string | null; count: number}[] => {
    const counts = new Map<string | null, number>();
    for (const row of rows) {
        const code = row.departmentCode?.trim() || null;
        counts.set(code, (counts.get(code) || 0) + 1);
    }
    return [...counts].map(([code, count]) => ({code, count})).sort((left, right) => left.code === right.code ? 0 : left.code === null ? 1
        : right.code === null ? -1 : left.code.localeCompare(right.code, "pl"));
};
export const batchLookupReport = (rows: BatchParcel[], context = {totalCount: rows.length}, now = new Date()) => [
    "Manager Terminal — kontrola statusów paczek", `Utworzono: ${now.toLocaleString("pl-PL")}`,
    `Wybrane pozycje: ${rows.length}/${context.totalCount}`,
    ...rows.map((row) => `${row.code}: ${row.state === "FOUND" ? row.shipmentStatus : row.state === "NOT_FOUND" ? "Nie znaleziono" : row.state === "CHECKING" || !row.checkedAt ? "Nie sprawdzono" : `Błąd odczytu${row.errorStatus !== null ? ` (HTTP ${row.errorStatus})` : ""}`}${row.checkedAt ? ` · sprawdzono ${row.checkedAt}` : ""}${row.departmentCode ? ` · ostatni oddział: ${row.departmentCode}` : ""}`),
    "Odczyt statusów nie zmienia danych i nie potwierdza fizycznej lokalizacji paczek.",
].join("\n");
