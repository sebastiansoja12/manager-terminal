import {XMLParser} from "fast-xml-parser";
import type {ScanMode} from "./types";

export type ProcessStatus = "CREATED" | "SUCCESS" | "FAILURE";

export type ProcessLog = {
    processId: string;
    request: string | null;
    response: string | null;
    createdAt: string | null;
    modifiedAt: string | null;
    status: ProcessStatus | null;
    faultDescription: string | null;
    deviceInformation?: {deviceId: string | null; departmentCode: string | null} | null;
};

// Spring returns a Page either in the classic shape or wrapped in {content, page}.
export type ProcessLogPage = {
    content: ProcessLog[];
    last?: boolean;
    totalPages?: number;
    number?: number;
    page?: {number: number; totalPages: number};
};

export type ProcessOutcome = "SUCCESS" | "PARTIAL" | "FAILED" | "PENDING";

export type ProcessParcel = {
    trackingNumber: string;
    success: boolean | null;
    message: string | null;
    newTrackingNumber: string | null;
};

export type ProcessSummary = {
    id: string;
    mode: ScanMode | null;
    title: string;
    subtitle: string | null;
    createdAt: string | null;
    outcome: ProcessOutcome;
    outcomeLabel: string;
    parcels: ProcessParcel[];
    problem: string | null;
    palletCode?: string | null;
};

export const OUTCOME_LABELS: Record<ProcessOutcome, string> = {
    SUCCESS: "Udane",
    PARTIAL: "Częściowo udane",
    FAILED: "Nieudane",
    PENDING: "W toku",
};

const parser = new XMLParser({
    removeNSPrefix: true,
    ignoreAttributes: true,
    parseTagValue: false,
    trimValues: true,
    isArray: (name) => name.endsWith("Detail"),
});

type XmlNode = Record<string, unknown>;

const node = (value: unknown): XmlNode => (value && typeof value === "object" && !Array.isArray(value) ? value as XmlNode : {});

const text = (parent: XmlNode, name: string): string | null => {
    const value = parent[name];
    if (value === undefined || value === null || typeof value === "object") {
        return null;
    }
    const trimmed = String(value).trim();
    return trimmed || null;
};

const list = (parent: XmlNode, wrapper: string, item: string): XmlNode[] => {
    const items = node(parent[wrapper])[item];
    return Array.isArray(items) ? items.map(node) : [];
};

const parseXml = (xml: string | null): XmlNode => {
    if (!xml || !xml.trim().startsWith("<")) {
        return {};
    }
    try {
        return node(parser.parse(xml));
    } catch {
        return {};
    }
};

const plural = (count: number, one: string, few: string, many: string) => {
    if (count === 1) {
        return one;
    }
    const lastTwo = count % 100;
    const last = count % 10;
    return last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
};

export const parcelCount = (count: number) => `${count} ${plural(count, "paczka", "paczki", "paczek")}`;

const BACKEND_MESSAGES: [RegExp, (match: RegExpMatchArray) => string][] = [
    [/^Shipment with tracking number (.+) not found$/i, (match) => `Nie znaleziono przesyłki ${match[1]}`],
    [/^Shipment was not found$/i, () => "Nie znaleziono przesyłki"],
    [/^Tracking number is required$/i, () => "Brak numeru przesyłki"],
    [/^Shipment must be scanned at pickup$/i, () => "Przy odbiorze przesyłkę trzeba zeskanować"],
    [/^Shipment was not collected because another shipment in the request was rejected$/i, () => "Nie odebrano, bo inna przesyłka w zgłoszeniu została odrzucona"],
    [/^Shipment must be scanned at delivery$/i, () => "Przy doręczeniu przesyłkę trzeba zeskanować"],
    [/^Shipment was not handed over because another shipment in the request was rejected$/i, () => "Nie wydano, bo inna przesyłka w zgłoszeniu została odrzucona"],
    [/^Shipment not found$/i, () => "Nie znaleziono przesyłki"],
    [/^Recipient signature is required$/i, () => "Wymagany jest podpis odbiorcy"],
    [/^Recipient name is required when the recipient signs$/i, () => "Podaj imię i nazwisko osoby podpisującej"],
    [/^Recipient signature is required because the handover code could not be verified$/i, () => "Nie udało się sprawdzić kodu doręczenia, więc wymagany jest podpis odbiorcy"],
    [/^Recipient signature or handover code is required$/i, () => "Wymagany jest podpis odbiorcy lub kod doręczenia"],
    [/^Handover code is required$/i, () => "Wymagany jest kod doręczenia"],
    [/^Operator does not allow handing shipments over to a neighbour$/i, () => "Operator nie pozwala wydawać przesyłek sąsiadowi"],
    [/^Operator does not allow leaving shipments in a safe place$/i, () => "Operator nie pozwala zostawiać przesyłek w bezpiecznym miejscu"],
    [/^Neighbour signature is required$/i, () => "Wymagany jest podpis sąsiada"],
    [/^Describe the safe place where the shipment was left$/i, () => "Opisz, gdzie zostawiono przesyłkę"],
    [/^Handover code is invalid$/i, () => "Nieprawidłowy kod doręczenia"],
    [/^Handover code has expired$/i, () => "Kod doręczenia wygasł"],
    [/^Handover code is locked after too many attempts$/i, () => "Kod doręczenia zablokowano po zbyt wielu próbach"],
    [/^Handover code could not be checked, try again$/i, () => "Nie udało się sprawdzić kodu doręczenia, spróbuj ponownie"],
    [/^Tracking number is duplicated in request$/i, () => "Numer zeskanowano więcej niż raz"],
    [/^Shipment cannot be collected from status (\w+)$/i, (match) => `Nie można odebrać przesyłki w statusie „${shipmentStatusLabel(match[1])}”`],
    [/^Shipment cannot be handed over$/i, () => "Nie można wydać tej przesyłki"],
    [/^Shipment cannot be sent out for delivery from status (\w+)$/i, (match) => `Nie można wydać do doręczenia przesyłki w statusie „${shipmentStatusLabel(match[1])}”`],
    [/^Shipment cannot be accepted in department from status (\w+)$/i, (match) => `Nie można przyjąć na oddział przesyłki w statusie „${shipmentStatusLabel(match[1])}”`],
    [/^Shipment \S+ is not assigned to the courier$/i, () => "Przesyłka nie jest przypisana do Ciebie"],
    [/^Shipment \S+ is not in its destination department$/i, () => "Przesyłka nie jest w oddziale doręczającym"],
    [/^Shipment \S+ has reached the delivery attempt limit$/i, () => "Wykorzystano wszystkie próby doręczenia. Przesyłka do zwrotu"],
    [/^Current user is not registered as a courier$/i, () => "Zalogowany użytkownik nie jest kurierem"],
    [/^Delivered shipment cannot be changed$/i, () => "Doręczonej przesyłki nie można zmienić"],
    [/^Cannot return shipment in current status$/i, () => "Przesyłki w obecnym statusie nie można zwrócić"],
    [/^Wrong return token$/i, () => "Nieprawidłowy token zwrotu"],
    [/^Wrong delivery status$/i, () => "Nieprawidłowy status dostawy"],
    [/^Wrong process type$/i, () => "Nieprawidłowy rodzaj operacji"],
    [/pair key/i, () => "Urządzenie nie jest sparowane z systemem"],
];

// Backend errors are English and technical; known ones are translated, others are shown as they are.
export const humanMessage = (message: string | null | undefined): string | null => {
    const trimmed = message?.trim();
    if (!trimmed) {
        return null;
    }
    for (const [pattern, translate] of BACKEND_MESSAGES) {
        const match = trimmed.match(pattern);
        if (match) {
            return translate(match);
        }
    }
    return trimmed;
};

// Kept local: these modules run under `node --test`, where only type imports between them resolve.
const SHIPMENT_STATUS_LABELS: Record<string, string> = {
    PLANNED: "Planowana",
    CREATED: "Utworzona",
    PREPARED: "Przygotowana",
    COLLECTED: "Odebrana przez kuriera",
    ACCEPTED: "Przyjęta",
    REROUTE: "Zmiana trasy",
    SENT: "Wysłana",
    OUT_FOR_DELIVERY: "Wydana do doręczenia",
    HANDOVER: "Przekazana odbiorcy",
    DELIVERY: "Dostarczona",
    RETURN: "Zwrot",
    REDIRECT: "Przekierowana",
    CANCELED: "Anulowana",
    UNDELIVERABLE: "Niedoręczalna",
};

const shipmentStatusLabel = (status: string | null | undefined) =>
    status ? SHIPMENT_STATUS_LABELS[status] || status : null;

const PROCESS_TYPE_MODES: Record<string, ScanMode> = {RETURN: "RETURN", REJECT: "REJECT", MISS: "MISS"};

type ParsedRequest = {mode: ScanMode | null; trackingNumbers: string[]; palletCode: string | null; detail: string | null};

// Typed roots (RejectRequest...) carry the details directly; logs stored before them used TerminalRequest wrappers.
const DELIVERY_PROCESSES: Record<string, {request: string; response: string; legacy: string; details: string; detail: string}> = {
    RETURN: {request: "ReturnRequest", response: "ReturnResponse", legacy: "DeliveryReturn",
        details: "DeliveryReturnDetails", detail: "DeliveryReturnDetail"},
    REJECT: {request: "RejectRequest", response: "RejectResponse", legacy: "DeliveryReject",
        details: "DeliveryRejectDetails", detail: "DeliveryRejectDetail"},
    MISS: {request: "MissedRequest", response: "MissedResponse", legacy: "DeliveryMissed",
        details: "DeliveryMissedDetails", detail: "DeliveryMissedDetail"},
};

const codes = (details: XmlNode[]) =>
    details.map((detail) => text(detail, "TrackingNumber")).filter((code): code is string => Boolean(code));

const deliveryRequest = (mode: ScanMode, container: XmlNode): ParsedRequest => {
    const process = DELIVERY_PROCESSES[mode];
    const details = list(container, process.details, process.detail);
    const reason = mode === "REJECT" ? text(details[0] || {}, "RejectReason") : null;
    return {mode, trackingNumbers: codes(details), palletCode: null, detail: reason ? `Powód: ${reason}` : null};
};

const deliveryResponse = (mode: ScanMode, document: XmlNode): XmlNode => {
    const process = DELIVERY_PROCESSES[mode];
    const typed = node(document[process.response]);
    return Object.keys(typed).length ? typed : node(node(document.TerminalResponse)[`${process.legacy}Response`]);
};

const deliveryResponseDetails = (mode: ScanMode, response: XmlNode) => {
    const legacy = DELIVERY_PROCESSES[mode].legacy;
    return list(response, `${legacy}ResponseDetails`, `${legacy}ResponseDetail`);
};

export const parseProcessRequest = (xml: string | null): ParsedRequest => {
    const document = parseXml(xml);
    if (document.CollectRequest) {
        return {mode: "COLLECT", trackingNumbers: codes(list(node(document.CollectRequest), "CollectDetails", "CollectDetail")),
            palletCode: null, detail: null};
    }
    if (document.HandoverRequest) {
        const details = node(node(document.HandoverRequest).HandoverDetails);
        const recipient = text(details, "RecipientName");
        return {mode: "HANDOVER", trackingNumbers: codes(list(node(document.HandoverRequest), "HandoverDetails", "HandoverDetail")),
            palletCode: null, detail: recipient ? `Odebrał(a): ${recipient}` : null};
    }
    if (document.AcceptRequest) {
        return {mode: "ACCEPT",
            trackingNumbers: codes(list(node(document.AcceptRequest), "AcceptDetails", "AcceptDetail")),
            palletCode: null, detail: null};
    }
    if (document.OutForDeliveryRequest) {
        return {mode: "OUT_FOR_DELIVERY",
            trackingNumbers: codes(list(node(document.OutForDeliveryRequest), "OutForDeliveryDetails", "OutForDeliveryDetail")),
            palletCode: null, detail: null};
    }
    if (document.PalletScanRequest) {
        return {mode: "PALLET", trackingNumbers: [], palletCode: text(node(document.PalletScanRequest), "PalletTrackingNumber"),
            detail: null};
    }
    if (document.PalletUnloadRequest) {
        return {mode: "PALLET_UNLOAD", trackingNumbers: [],
            palletCode: text(node(document.PalletUnloadRequest), "PalletTrackingNumber"), detail: null};
    }
    const typedMode = Object.keys(DELIVERY_PROCESSES)
        .find((processType) => document[DELIVERY_PROCESSES[processType].request]);
    if (typedMode) {
        const mode = PROCESS_TYPE_MODES[typedMode];
        return deliveryRequest(mode, node(document[DELIVERY_PROCESSES[typedMode].request]));
    }
    if (document.TerminalRequest) {
        const request = node(document.TerminalRequest);
        const mode = PROCESS_TYPE_MODES[text(request, "ProcessType") || ""] || null;
        if (!mode) {
            return {mode: null, trackingNumbers: [], palletCode: null, detail: null};
        }
        return deliveryRequest(mode, node(request[`${DELIVERY_PROCESSES[mode].legacy}Request`]));
    }
    return {mode: null, trackingNumbers: [], palletCode: null, detail: null};
};

type ParsedResponse = {parcels: ProcessParcel[]; detail: string | null; problem: string | null; overallSuccess: boolean | null};

const newNumber = (detail: XmlNode) => {
    const original = text(detail, "TrackingNumber");
    const replacement = text(detail, "NewTrackingNumber");
    return replacement && replacement !== original ? replacement : null;
};

const flag = (value: string | null) => (value === null ? null : value === "true");

const PARCEL_RESPONSES: Partial<Record<ScanMode, {name: string; success: string}>> = {
    ACCEPT: {name: "Accept", success: "Przyjęta na oddział"},
    COLLECT: {name: "Collect", success: "Odebrana od klienta"},
    HANDOVER: {name: "Handover", success: "Doręczona odbiorcy"},
    OUT_FOR_DELIVERY: {name: "OutForDelivery", success: "Wydana do doręczenia"},
};

export const parseProcessResponse = (mode: ScanMode | null, xml: string | null): ParsedResponse => {
    const document = parseXml(xml);
    const prefix = mode ? PARCEL_RESPONSES[mode] : undefined;
    if (mode && prefix) {
        const response = node(document[`${prefix.name}Response`]);
        const parcels = list(response, `${prefix.name}ResponseDetails`, `${prefix.name}ResponseDetail`).map((detail) => {
            const success = text(detail, "Success") === "true";
            return {
                trackingNumber: text(detail, "TrackingNumber") || "",
                success,
                message: success
                    ? prefix.success
                    : humanMessage(text(detail, "ErrorMessage")) || "Nie udało się",
                newTrackingNumber: null,
            };
        });
        return {parcels, detail: null, problem: null, overallSuccess: flag(text(response, "Success"))};
    }
    if (mode === "PALLET" || mode === "PALLET_UNLOAD") {
        const response = node(document[mode === "PALLET" ? "PalletScanResponse" : "PalletUnloadResponse"]);
        const parcels = list(response, "PalletScanResponseDetails", "PalletScanResponseDetail").map((detail) => {
            const success = text(detail, "Success") === "true";
            return {
                trackingNumber: text(detail, "TrackingNumber") || "",
                success,
                message: success
                    ? (shipmentStatusLabel(text(detail, "ShipmentStatus")) ? `Status: ${shipmentStatusLabel(text(detail, "ShipmentStatus"))}` : "Zaktualizowana")
                    : humanMessage(text(detail, "ErrorMessage")) || "Nie udało się",
                newTrackingNumber: null,
            };
        });
        const detail = [
            text(response, "PalletStatus") ? `Paleta: ${text(response, "PalletStatus")}` : null,
            text(response, "AlreadyLoaded") === "true" ? "była już załadowana" : null,
            text(response, "AlreadyUnloaded") === "true" ? "była już rozładowana" : null,
        ].filter(Boolean).join(", ") || null;
        return {parcels, detail, problem: humanMessage(text(response, "ErrorMessage")), overallSuccess: flag(text(response, "Success"))};
    }
    if (mode === "REJECT") {
        const response = deliveryResponse(mode, document);
        const parcels = deliveryResponseDetails(mode, response)
            .map((detail) => {
                const success = text(detail, "Success") !== "false";
                return {
                    trackingNumber: text(detail, "TrackingNumber") || "",
                    success,
                    message: success
                        ? (newNumber(detail) ? "Odmowa przyjęta — przesyłka wraca do nadawcy" : "Odmowa przyjęta")
                        : humanMessage(text(detail, "ErrorMessage")) || "Nie udało się zarejestrować odmowy",
                    newTrackingNumber: success ? newNumber(detail) : null,
                };
            });
        return {parcels, detail: null, problem: humanMessage(text(response, "ErrorMessage")),
            overallSuccess: flag(text(response, "Success")) ?? (parcels.length ? parcels.every((parcel) => parcel.success) : null)};
    }
    if (mode === "RETURN") {
        const response = deliveryResponse(mode, document);
        const parcels = deliveryResponseDetails(mode, response)
            .map((detail) => {
                const error = humanMessage(text(detail, "ErrorMessage"));
                const success = !error && text(detail, "UpdateStatus") !== "NOT_OK" && text(detail, "UpdateStatus") !== "ERROR";
                return {
                    trackingNumber: text(detail, "TrackingNumber") || "",
                    success,
                    message: success
                        ? (newNumber(detail) ? "Zwrot zarejestrowany — utworzono przesyłkę zwrotną" : "Zwrot zarejestrowany")
                        : error || "Nie udało się zarejestrować zwrotu",
                    newTrackingNumber: success ? newNumber(detail) : null,
                };
            });
        return {parcels, detail: null, problem: humanMessage(text(response, "ErrorMessage")),
            overallSuccess: flag(text(response, "Success"))};
    }
    if (mode === "MISS") {
        const response = deliveryResponse(mode, document);
        return {parcels: [], detail: null, problem: humanMessage(text(response, "ErrorMessage")),
            overallSuccess: flag(text(response, "Success"))};
    }
    return {parcels: [], detail: null, problem: null, overallSuccess: null};
};

const TITLES: Record<ScanMode, string> = {
    ACCEPT: "Przyjęcie na oddział",
    COLLECT: "Odbiór od klienta",
    HANDOVER: "Doręczenie",
    OUT_FOR_DELIVERY: "Wydanie do doręczenia",
    PALLET: "Skan palety",
    PALLET_UNLOAD: "Rozładunek palety",
    RETURN: "Zwrot",
    REJECT: "Odmowa przyjęcia",
    MISS: "Nieobecny odbiorca",
};

const MISS_MESSAGES: Record<ProcessStatus, string> = {
    SUCCESS: "Zgłoszono nieobecność odbiorcy",
    FAILURE: "Nie udało się zgłosić nieobecności",
    CREATED: "Zgłoszenie w toku",
};

// Request parcels come first; response details complete them, and parcels known only from the response
// (shipments loaded on a pallet) are appended.
const mergeParcels = (requested: string[], answered: ProcessParcel[]): ProcessParcel[] => {
    const merged: ProcessParcel[] = requested.map((trackingNumber) => ({trackingNumber, success: null, message: null, newTrackingNumber: null}));
    const used = new Set<number>();
    for (const parcel of answered) {
        const index = merged.findIndex((candidate, position) => !used.has(position) && candidate.trackingNumber === parcel.trackingNumber);
        if (index >= 0) {
            merged[index] = parcel;
            used.add(index);
        } else {
            merged.push(parcel);
        }
    }
    return merged;
};

const outcomeOf = (status: ProcessStatus | null, parcels: ProcessParcel[], overallSuccess: boolean | null): ProcessOutcome => {
    const succeeded = parcels.filter((parcel) => parcel.success === true).length;
    const failed = parcels.filter((parcel) => parcel.success === false).length;
    if (status === "FAILURE") {
        return succeeded ? "PARTIAL" : "FAILED";
    }
    if (status !== "SUCCESS" && !succeeded && !failed && overallSuccess === null) {
        return "PENDING";
    }
    if (failed && succeeded) {
        return "PARTIAL";
    }
    if (failed || overallSuccess === false) {
        return succeeded ? "PARTIAL" : "FAILED";
    }
    return "SUCCESS";
};

export const summarizeProcess = (log: ProcessLog): ProcessSummary => {
    const request = parseProcessRequest(log.request);
    const response = parseProcessResponse(request.mode, log.response);
    let parcels = mergeParcels(request.trackingNumbers, response.parcels);
    if (request.mode === "MISS") {
        parcels = parcels.map((parcel) => ({
            ...parcel,
            success: log.status === "SUCCESS" ? true : log.status === "FAILURE" ? false : null,
            message: MISS_MESSAGES[log.status || "CREATED"],
        }));
    } else if (log.status === "FAILURE") {
        parcels = parcels.map((parcel) => (parcel.success === null ? {...parcel, success: false} : parcel));
    }
    const outcome = outcomeOf(log.status, parcels, response.overallSuccess);
    const baseTitle = request.mode ? TITLES[request.mode] : "Inna operacja";
    const title = request.mode === "PALLET" || request.mode === "PALLET_UNLOAD"
        ? `${baseTitle}${request.palletCode ? ` ${request.palletCode}` : ""}`
        : parcels.length > 1 ? `${baseTitle} · ${parcelCount(parcels.length)}` : baseTitle;
    const subtitle = [request.detail, response.detail].filter(Boolean).join(" · ") || null;
    return {
        id: log.processId,
        mode: request.mode,
        title,
        subtitle,
        createdAt: log.createdAt,
        outcome,
        outcomeLabel: OUTCOME_LABELS[outcome],
        parcels,
        problem: humanMessage(log.faultDescription) || response.problem,
        palletCode: request.palletCode,
    };
};

export type ProcessParcelFilter = "ALL" | "FAILED" | "SUCCESS" | "PENDING";
const processSearchText = (text: string) => text.toLocaleLowerCase("pl-PL").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
export const filterProcessParcels = (parcels: ProcessParcel[], query: string, filter: ProcessParcelFilter) => {
    const term = processSearchText(query.trim());
    return parcels.filter((parcel) => (filter === "ALL" || filter === "FAILED" && parcel.success === false
        || filter === "SUCCESS" && parcel.success === true || filter === "PENDING" && parcel.success === null)
        && (!term || [parcel.trackingNumber, parcel.newTrackingNumber, parcel.message].some((value) => value && processSearchText(value).includes(term))));
};

export const filterProcesses = (processes: ProcessSummary[], query: string, mode: ScanMode | "ALL", outcome: ProcessOutcome | "ALL") => {
    const terms = processSearchText(query.trim()).split(/\s+/).filter(Boolean);
    return processes.filter((process) => {
        if (mode !== "ALL" && process.mode !== mode || outcome !== "ALL" && process.outcome !== outcome) { return false; }
        const text = processSearchText([process.id, process.title, process.palletCode, process.problem,
            ...process.parcels.flatMap((parcel) => [parcel.trackingNumber, parcel.newTrackingNumber, parcel.message]),
        ].filter(Boolean).join(" "));
        return terms.every((term) => text.includes(term));
    });
};

export const mergeProcessPages = (current: ProcessSummary[], next: ProcessSummary[], hasMore: boolean): ProcessSummary[] => {
    const known = new Map(current.map((process) => [process.id, process]));
    const previousCount = known.size;
    for (const process of next) { known.set(process.id, process); }
    if (hasMore && known.size === previousCount) {
        throw new Error("Serwer nie zwrócił nowych procesów. Odśwież listę przed pobraniem starszych operacji.");
    }
    return [...known.values()];
};

export const processListReport = (visible: ProcessSummary[], context: {loadedCount: number; hasMore: boolean; loadedAt: string | null}, now = new Date()) => [
    "Manager Terminal — przegląd moich procesów", `Utworzono: ${now.toLocaleString("pl-PL")}`, `Dane z: ${context.loadedAt || "nie ustalono"}`,
    `Wybrane procesy: ${visible.length}/${context.loadedCount} odczytanych`,
    context.hasMore ? "Istnieją starsze strony, których nie uwzględniono w raporcie." : "Raport obejmuje wyłącznie procesy odczytane w bieżącym widoku.",
    ...visible.map((process) => `- ${process.id}: ${process.title} · ${process.outcomeLabel}${process.createdAt ? ` · ${process.createdAt}` : ""} · pozycje: ${process.parcels.length}`),
].join("\n");

export const processResultReport = (process: ProcessSummary, visible: ProcessParcel[], now = new Date()) => [
    "Manager Terminal — wynik procesu", `Utworzono: ${now.toLocaleString("pl-PL")}`,
    `Proces: ${process.id}`, `Operacja: ${process.title}`, `Wynik: ${process.outcomeLabel}`,
    ...(process.createdAt ? [`Data procesu: ${process.createdAt}`] : []),
    `Wybrane pozycje: ${visible.length}/${process.parcels.length}`,
    ...visible.map((parcel) => `${parcel.trackingNumber || "Bez numeru"}: ${parcel.success === true ? "OK" : parcel.success === false ? "BŁĄD" : "Niepotwierdzony wynik"}${parcel.newTrackingNumber ? ` · nowy numer: ${parcel.newTrackingNumber}` : ""}${parcel.message ? ` · ${parcel.message.replace(/\s+/g, " ")}` : ""}`),
    "Raport wybranych wyników. Nie zawiera surowych żądań SOAP, podpisów ani tokenów zwrotu.",
].join("\n");

export const pageItems = (page: ProcessLogPage | ProcessLog[] | null | undefined): ProcessLog[] => {
    if (!page) {
        return [];
    }
    return Array.isArray(page) ? page : page.content || [];
};

export const hasNextPage = (page: ProcessLogPage | null | undefined): boolean => {
    if (!page || Array.isArray(page)) {
        return false;
    }
    if (typeof page.last === "boolean") {
        return !page.last;
    }
    const number = page.page?.number ?? page.number ?? 0;
    const totalPages = page.page?.totalPages ?? page.totalPages ?? 0;
    return number + 1 < totalPages;
};

export const outcomeTone = (outcome: ProcessOutcome): "success" | "warning" | "danger" | "info" =>
    outcome === "SUCCESS" ? "success" : outcome === "PARTIAL" ? "warning" : outcome === "FAILED" ? "danger" : "info";
