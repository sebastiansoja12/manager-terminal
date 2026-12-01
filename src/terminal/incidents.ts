export const INCIDENT_CATEGORIES = {
    DAMAGED: "Uszkodzona paczka",
    MISSING: "Brak paczki",
    INVALID_ADDRESS: "Błędny adres",
    LABEL_ISSUE: "Problem z etykietą",
    WEIGHT_MISMATCH: "Nieprawidłowa waga lub wymiary",
    MISSING_DOCUMENTS: "Brak dokumentów",
    OTHER: "Inny problem",
} as const;

export const INCIDENT_SEVERITIES = {LOW: "Niski", MEDIUM: "Średni", CRITICAL: "Krytyczny"} as const;
export const INCIDENT_STATUSES = {OPEN: "Otwarte", IN_PROGRESS: "W obsłudze", RESOLVED: "Rozwiązane"} as const;
export const INCIDENT_RESOLUTIONS: Record<string, string> = {
    EXPLAINED: "Wyjaśniono", DATA_CORRECTED: "Poprawiono dane", DUPLICATE: "Duplikat zgłoszenia",
    INVALID_REPORT: "Nieprawidłowe zgłoszenie", CANCELED: "Anulowano zgłoszenie", REPACKED: "Przepakowano",
    COSMETIC_DAMAGE_ACCEPTED: "Zaakceptowano drobne uszkodzenie", DESTROYED_DISPOSED: "Zniszczono lub zutylizowano",
    REFUSED_BY_RECIPIENT: "Odbiorca odmówił przyjęcia", DAMAGE_CLAIM_FILED: "Złożono reklamację uszkodzenia",
    FOUND: "Odnaleziono paczkę", MISSORTED_REDIRECTED: "Przekierowano po błędnym sortowaniu",
    DELIVERED_WITHOUT_SCAN: "Doręczono bez skanu", STOLEN: "Kradzież", WRITTEN_OFF: "Spisano ze stanu",
    ADDRESS_CORRECTED: "Poprawiono adres", ADDRESS_OBTAINED: "Uzyskano adres", REDIRECTED_TO_PICKUP_POINT: "Przekierowano do punktu odbioru",
    RETURN_CREATED: "Utworzono zwrot", LABEL_REPRINTED: "Wydrukowano ponownie etykietę", MANUALLY_LABELED: "Oznaczono ręcznie",
    WEIGHT_CORRECTED: "Skorygowano wagę", WEIGHT_CORRECTED_SURCHARGE: "Skorygowano wagę z dopłatą",
    DOCUMENTS_RECEIVED: "Otrzymano dokumenty", DOCUMENTS_REGENERATED: "Wygenerowano ponownie dokumenty", REROUTED: "Zmieniono trasę",
};
export const INCIDENT_ENTRY_LABELS: Record<string, string> = {
    REPORTED: "Zgłoszenie", ASSIGNED: "Przyjęcie do obsługi", COMMENTED: "Komentarz", RESOLVED: "Rozwiązanie", REOPENED: "Ponowne otwarcie",
};
export const MAX_INCIDENT_TEXT = 2000;
export const MAX_INCIDENT_PHOTO_BYTES = 5 * 1024 * 1024;

export type IncidentCategory = keyof typeof INCIDENT_CATEGORIES;
export const INCIDENT_DESCRIPTION_TEMPLATES: Record<IncidentCategory, string[]> = {
    DAMAGED: ["Rozerwane opakowanie", "Paczka zamoczona", "Widoczne wgniecenia"],
    MISSING: ["Nie znaleziono paczki podczas kontroli załadunku", "Brak paczki na palecie", "Paczka niewidoczna w miejscu składowania"],
    INVALID_ADDRESS: ["Nieprawidłowy numer budynku", "Brak numeru lokalu", "Adres nie istnieje"],
    LABEL_ISSUE: ["Nieczytelny kod kreskowy", "Uszkodzona etykieta", "Etykieta nie odpowiada paczce"],
    WEIGHT_MISMATCH: ["Masa różni się od deklarowanej", "Wymiary różnią się od deklarowanych"],
    MISSING_DOCUMENTS: ["Brak dokumentów przewozowych", "Brak wymaganych dokumentów"],
    OTHER: ["Proszę o kontakt dyspozytora"],
};
export const appendIncidentTemplate = (current: string, template: string): string => {
    const text = template.trim();
    if (!text || current.split(/\r?\n/).some((line) => line.trim() === text)) { return current; }
    const next = current.trimEnd() ? `${current.trimEnd()}\n${text}` : text;
    if (next.length > MAX_INCIDENT_TEXT) { throw new Error("Dodanie szablonu przekroczy limit 2000 znaków. Skróć opis i spróbuj ponownie."); }
    return next;
};
export const incidentCategoryFromParam = (value: unknown): IncidentCategory => typeof value === "string" && Object.hasOwn(INCIDENT_CATEGORIES, value)
    ? value as IncidentCategory : "DAMAGED";
export const incidentIdFromParam = (value: unknown): string | null => {
    if (typeof value !== "string") { return null; }
    const id = value.trim();
    return /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n ? id : null;
};
export type IncidentSeverity = keyof typeof INCIDENT_SEVERITIES;
export type IncidentId = {value: number | string};
export type IncidentActor = {userId: IncidentId; username: string | null};
export type Incident = {
    incidentId: IncidentId;
    shipmentId: IncidentId;
    trackingNumber: string | null;
    category: IncidentCategory;
    severity: IncidentSeverity;
    status: keyof typeof INCIDENT_STATUSES;
    description: string | null;
    reportedAt: string;
    reporter: IncidentActor;
    assignee: IncidentActor | null;
    resolution?: string | null;
    resolvedAt?: string | null;
    updatedAt?: string | null;
    entries: {type: string; actor: IncidentActor; text: string | null; occurredAt: string}[];
};
export type IncidentPage = {incidents: Incident[]; page: number; size: number; totalElements: number};
export type IncidentShipment = {shipmentId: IncidentId; trackingNumber: {value: string}};
export type IncidentPhoto = {uri: string; base64: string; capturedAt: string};
export type IncidentReport = {shipmentId: IncidentId; category: IncidentCategory; severity: IncidentSeverity; description: string};

export const incidentResolutionSummary = (incident: Incident): {label: string; resolvedAt: string | null} | null => {
    if (incident.status !== "RESOLVED") { return null; }
    const code = typeof incident.resolution === "string" ? incident.resolution.trim() : "";
    return {label: code ? Object.hasOwn(INCIDENT_RESOLUTIONS, code) ? INCIDENT_RESOLUTIONS[code] : code : "Nie podano sposobu rozwiązania",
        resolvedAt: incident.resolvedAt && Number.isFinite(Date.parse(incident.resolvedAt)) ? incident.resolvedAt : null};
};

export const incidentLastActivity = (incident: Incident): string | null => {
    const timestamps = [incident.reportedAt, incident.updatedAt, ...incident.entries.map((entry) => entry.occurredAt),
        ...(incident.status === "RESOLVED" ? [incident.resolvedAt] : [])];
    let latest: string | null = null;
    let latestTime = Number.NEGATIVE_INFINITY;
    for (const timestamp of timestamps) {
        if (typeof timestamp !== "string") { continue; }
        const time = Date.parse(timestamp);
        if (Number.isFinite(time) && time > latestTime) { latest = timestamp; latestTime = time; }
    }
    return latest;
};

export type IncidentHistoryFilter = {
    query: string;
    status: "ALL" | "ACTIVE" | Incident["status"];
    category: "ALL" | IncidentCategory;
    criticalOnly: boolean;
    order?: "NEWEST" | "PRIORITY" | "RECENT_ACTIVITY";
};
export const filterIncidentHistory = (incidents: Incident[], filter: IncidentHistoryFilter): Incident[] => {
    const normalize = (text: string) => text.toLocaleLowerCase("pl-PL").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
    const terms = normalize(filter.query.trim()).split(/\s+/).filter(Boolean);
    const activity = new Map<Incident, number>();
    if (filter.order === "RECENT_ACTIVITY") {
        for (const incident of incidents) {
            const at = incidentLastActivity(incident);
            if (at) { activity.set(incident, Date.parse(at)); }
        }
    }
    return incidents.filter((incident) => {
        if (filter.status === "ACTIVE" ? incident.status === "RESOLVED" : filter.status !== "ALL" && incident.status !== filter.status) { return false; }
        if (filter.category !== "ALL" && incident.category !== filter.category || filter.criticalOnly && incident.severity !== "CRITICAL") { return false; }
        const resolution = incidentResolutionSummary(incident);
        const text = normalize([String(incident.incidentId.value), incident.trackingNumber, INCIDENT_CATEGORIES[incident.category], incident.description, resolution?.label,
            ...incident.entries.map((entry) => entry.text),
        ].filter(Boolean).join(" "));
        return terms.every((term) => text.includes(term));
    }).sort((left, right) => {
        if (filter.order === "RECENT_ACTIVITY") { return ((activity.get(right) ?? Number.NEGATIVE_INFINITY) - (activity.get(left) ?? Number.NEGATIVE_INFINITY)) || 0; }
        if (filter.order === "PRIORITY") {
            const activeDifference = Number(right.status !== "RESOLVED") - Number(left.status !== "RESOLVED");
            if (activeDifference) { return activeDifference; }
            if (left.status !== "RESOLVED") {
                const severityRank = {LOW: 0, MEDIUM: 1, CRITICAL: 2};
                const severityDifference = severityRank[right.severity] - severityRank[left.severity];
                if (severityDifference) { return severityDifference; }
            }
        }
        return (Date.parse(right.reportedAt) || 0) - (Date.parse(left.reportedAt) || 0);
    });
};

export const myIncidentsReport = (incidents: Incident[], context: {totalIncidents: number; loadedAt: string | null}, now = new Date()) => [
    "Manager Terminal — zgłoszenia przypisane do operatora", `Utworzono: ${now.toLocaleString("pl-PL")}`,
    `Odczyt: ${context.loadedAt || "nie ustalono"}`, `Wybrane zgłoszenia: ${incidents.length}/${context.totalIncidents}`,
    ...incidents.map((incident) => {
        const resolution = incidentResolutionSummary(incident);
        return `#${incident.incidentId.value} · ${incident.trackingNumber || "numer paczki nieustalony"} · ${INCIDENT_CATEGORIES[incident.category]} · ${INCIDENT_STATUSES[incident.status]} · priorytet: ${INCIDENT_SEVERITIES[incident.severity]} · ${incident.reportedAt}${resolution ? ` · rozwiązanie: ${resolution.label}` : ""}`;
    }),
    "Raport zapisanych spraw przypisanych do zalogowanego operatora, zgodny z filtrami. Nie zmienia stanu zgłoszeń.",
].join("\n");

export const incidentTrackingNumber = async (client: {shipmentById(id: string): Promise<{shipment: {trackingNumber: {value: string}}}>}, incident: Incident): Promise<string> => {
    const normalize = (value: unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, "").toUpperCase() : "";
    const known = normalize(incident.trackingNumber);
    if (known) { return known; }
    const id = String(incident.shipmentId?.value);
    if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n
        || typeof incident.shipmentId.value === "number" && !Number.isSafeInteger(incident.shipmentId.value)) {
        throw new Error("Nie odczytano identyfikatora paczki tego zgłoszenia.");
    }
    const details = await client.shipmentById(id);
    const code = normalize(details.shipment?.trackingNumber?.value);
    if (!code) { throw new Error("Nie odczytano numeru paczki. Odśwież dane zgłoszenia."); }
    return code;
};

export const incidentCommentBody = (text: string): string => {
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > MAX_INCIDENT_TEXT) { throw new Error("Komentarz musi mieć od 1 do 2000 znaków."); }
    return JSON.stringify({text: trimmed});
};

export const TERMINAL_INCIDENT_RESOLUTIONS = [
    "EXPLAINED", "DATA_CORRECTED", "DUPLICATE", "INVALID_REPORT", "FOUND", "MISSORTED_REDIRECTED",
    "ADDRESS_CORRECTED", "ADDRESS_OBTAINED", "LABEL_REPRINTED", "MANUALLY_LABELED", "DOCUMENTS_RECEIVED", "DOCUMENTS_REGENERATED",
] as const;
export type TerminalIncidentResolution = (typeof TERMINAL_INCIDENT_RESOLUTIONS)[number];
export type IncidentDraftAction = {kind: "RESOLVE"; resolution: TerminalIncidentResolution} | {kind: "REOPEN"};
export const incidentResolutionNeedsNote = (resolution: TerminalIncidentResolution): boolean => resolution === "EXPLAINED" || resolution === "INVALID_REPORT";
const readIncidentAction = (value: unknown): IncidentDraftAction => {
    if (value && typeof value === "object" && "kind" in value) {
        if (value.kind === "REOPEN") { return {kind: "REOPEN"}; }
        if (value.kind === "RESOLVE" && "resolution" in value && TERMINAL_INCIDENT_RESOLUTIONS.some((code) => code === value.resolution)) {
            return {kind: "RESOLVE", resolution: value.resolution as TerminalIncidentResolution};
        }
    }
    throw new Error("Nie odczytano wybranego działania dla zgłoszenia.");
};
export const incidentResolutionBody = (resolution: TerminalIncidentResolution, note: string): string => {
    readIncidentAction({kind: "RESOLVE", resolution});
    if (note.length > MAX_INCIDENT_TEXT || incidentResolutionNeedsNote(resolution) && !note.trim()) { throw new Error("Uzupełnij notatkę rozwiązania (do 2000 znaków)."); }
    return JSON.stringify({resolution, note: note.trim() || null});
};
export const incidentReopenBody = (reason: string): string => {
    if (!reason.trim() || reason.length > MAX_INCIDENT_TEXT) { throw new Error("Powód ponownego otwarcia musi mieć od 1 do 2000 znaków."); }
    return JSON.stringify({reason: reason.trim()});
};

export type IncidentCommentDraft = {text: string; reviewRequired: boolean; updatedAt: string | null; action?: IncidentDraftAction};
export const emptyIncidentCommentDraft = (): IncidentCommentDraft => ({text: "", reviewRequired: false, updatedAt: null});
export const readIncidentCommentDraft = (value: unknown): IncidentCommentDraft => {
    if (value === null) { return emptyIncidentCommentDraft(); }
    if (!value || typeof value !== "object" || !("text" in value) || typeof value.text !== "string" || value.text.length > MAX_INCIDENT_TEXT
        || !("reviewRequired" in value) || typeof value.reviewRequired !== "boolean" || !("updatedAt" in value)
        || value.updatedAt !== null && (typeof value.updatedAt !== "string" || !Number.isFinite(Date.parse(value.updatedAt)))) {
        throw new Error("Nie odczytano zapisanego komentarza. Dane nie zostały nadpisane.");
    }
    const action = "action" in value && value.action !== undefined ? readIncidentAction(value.action) : undefined;
    return {text: value.text, reviewRequired: value.reviewRequired, updatedAt: value.updatedAt as string | null, ...(action ? {action} : {})};
};
export const incidentCommentDraftIsEmpty = (draft: IncidentCommentDraft) => !draft.text.trim() && !draft.reviewRequired && !draft.action;
export const restoreIncidentCommentDraft = (stored: unknown, unsaved?: IncidentCommentDraft): IncidentCommentDraft => {
    const saved = readIncidentCommentDraft(stored);
    return unsaved ? {...unsaved, reviewRequired: saved.reviewRequired || unsaved.reviewRequired} : saved;
};
export const incidentCommentDraftKey = (server: string, userId: number | string, incidentId: string) => `terminal.incident-comment.${JSON.stringify([server, String(userId), incidentId])}`;
export const incidentCommentDraftPrefix = (server: string, userId: number | string) => `terminal.incident-comment.${JSON.stringify([server, String(userId)]).slice(0, -1)},`;
export const listIncidentCommentDrafts = (entries: {key: string; value: unknown}[], server: string, userId: number | string) => {
    const drafts: {incidentId: string; draft: IncidentCommentDraft}[] = [];
    let invalidCount = 0;
    const prefix = incidentCommentDraftPrefix(server, userId);
    for (const entry of entries) {
        if (!entry.key.startsWith(prefix)) { continue; }
        try {
            const scope = JSON.parse(entry.key.slice("terminal.incident-comment.".length));
            if (!Array.isArray(scope) || scope.length !== 3 || scope[0] !== server || String(scope[1]) !== String(userId)
                || typeof scope[2] !== "string" || incidentIdFromParam(scope[2]) !== scope[2]) { invalidCount++; continue; }
            const draft = readIncidentCommentDraft(entry.value);
            if (!incidentCommentDraftIsEmpty(draft)) { drafts.push({incidentId: scope[2], draft}); }
        } catch { invalidCount++; }
    }
    drafts.sort((left, right) => (Date.parse(right.draft.updatedAt || "") || 0) - (Date.parse(left.draft.updatedAt || "") || 0)
        || left.incidentId.localeCompare(right.incidentId));
    return {drafts, invalidCount};
};

export const sendIncidentCommentDraft = async (draft: IncidentCommentDraft, actions: {
    persist(draft: IncidentCommentDraft): Promise<void>;
    send(text: string, action?: IncidentDraftAction): Promise<void>;
}): Promise<{cleared: boolean}> => {
    const snapshot = readIncidentCommentDraft(draft);
    const {text, action} = snapshot;
    if (action?.kind === "RESOLVE") { incidentResolutionBody(action.resolution, text); }
    else if (action?.kind === "REOPEN") { incidentReopenBody(text); }
    else { incidentCommentBody(text); }
    if (draft.reviewRequired) { throw new Error("Odśwież i sprawdź historię przed ponowieniem zapisu."); }
    // The saved marker survives a lost response or a failed cleanup after server acknowledgment.
    await actions.persist({...snapshot, text, reviewRequired: true, updatedAt: new Date().toISOString()});
    await actions.send(text, action);
    try { await actions.persist(emptyIncidentCommentDraft()); return {cleared: true}; }
    catch { return {cleared: false}; }
};

type AssignedIncidentClient = {incident(id: string): Promise<Incident>; commentIncident(id: string, text: string): Promise<void>};
export const loadAssignedIncident = async (client: Pick<AssignedIncidentClient, "incident">, id: string, userId: string): Promise<Incident> => {
    const requested = incidentIdFromParam(id);
    if (!requested) { throw new Error("Nieprawidłowy identyfikator zgłoszenia."); }
    const incident = await client.incident(requested);
    if (String(incident?.incidentId?.value) !== requested) { throw new Error("Serwer zwrócił inne zgłoszenie. Odśwież listę."); }
    if (String(incident.assignee?.userId?.value) !== userId) { throw new Error("Zgłoszenie nie jest już przypisane do Twojego konta. Odśwież listę."); }
    if (!["OPEN", "IN_PROGRESS", "RESOLVED"].includes(incident.status)) { throw new Error("Nie odczytano aktualnego stanu zgłoszenia."); }
    return incident;
};

export const commentAssignedIncident = async (client: AssignedIncidentClient, id: string, userId: string, text: string,
                                              requireCurrent?: () => void): Promise<void> => {
    incidentCommentBody(text);
    const incident = await loadAssignedIncident(client, id, userId);
    if (incident.status === "RESOLVED") { throw new Error("Zgłoszenie zostało rozwiązane. Odśwież jego historię."); }
    requireCurrent?.();
    await client.commentIncident(String(incident.incidentId.value), text.trim());
};

export const decideAssignedIncident = async (client: Pick<AssignedIncidentClient, "incident"> & {
    resolveIncident(id: string, resolution: TerminalIncidentResolution, note: string): Promise<void>;
    reopenIncident(id: string, reason: string): Promise<void>;
}, id: string, userId: string, action: IncidentDraftAction, text: string, requireCurrent?: () => void): Promise<void> => {
    const decision = readIncidentAction(action);
    const note = text.trim();
    if (decision.kind === "RESOLVE") { incidentResolutionBody(decision.resolution, text); }
    else { incidentReopenBody(text); }
    const incident = await loadAssignedIncident(client, id, userId);
    if (decision.kind === "REOPEN" && incident.status !== "RESOLVED") { throw new Error("Sprawa jest już otwarta. Odśwież i sprawdź historię."); }
    if (decision.kind === "RESOLVE" && incident.status === "RESOLVED") { throw new Error("Sprawa została już rozwiązana. Odśwież i sprawdź historię."); }
    requireCurrent?.();
    if (decision.kind === "RESOLVE") { await client.resolveIncident(id, decision.resolution, note); }
    else { await client.reopenIncident(id, note); }
};

export const incidentTimeline = (incident: Incident): Incident["entries"] => [...incident.entries]
    .sort((left, right) => (Date.parse(right.occurredAt) || 0) - (Date.parse(left.occurredAt) || 0));

export const summarizeMyIncidents = (incidents: Incident[]) => {
    const active = incidents.filter((incident) => incident.status !== "RESOLVED");
    return {total: incidents.length, active: active.length, critical: active.filter((incident) => incident.severity === "CRITICAL").length};
};

export const incidentHistoryReport = (incidents: Incident[], context: {trackingNumber: string; totalIncidents: number; loadedAt: string | null}, now = new Date()) => [
    "Manager Terminal — historia zgłoszeń przesyłki", `Utworzono: ${now.toLocaleString("pl-PL")}`,
    `Przesyłka: ${context.trackingNumber}`, `Odczyt historii: ${context.loadedAt || "nie ustalono"}`,
    `Wybrane zgłoszenia: ${incidents.length}/${context.totalIncidents}`,
    ...incidents.flatMap((incident) => {
        const resolution = incidentResolutionSummary(incident);
        return [
        `#${incident.incidentId.value} · ${INCIDENT_CATEGORIES[incident.category]} · ${INCIDENT_STATUSES[incident.status]} · priorytet: ${INCIDENT_SEVERITIES[incident.severity]}`,
        `Zgłoszono: ${incident.reportedAt}`,
        ...(resolution ? [`Rozwiązanie: ${resolution.label}${resolution.resolvedAt ? ` · ${resolution.resolvedAt}` : ""}`] : []),
        ...(incident.description ? [`Opis: ${incident.description.replace(/\s+/g, " ")}`] : []),
        ...incident.entries.map((entry) => `${entry.occurredAt} · ${INCIDENT_ENTRY_LABELS[entry.type] || entry.type}${entry.text ? `: ${entry.text.replace(/\s+/g, " ")}` : ""}`),
        ];
    }),
    "Raport zapisanych zgłoszeń zgodny z filtrami. Nie obejmuje niewysłanego formularza ani zdjęć.",
].join("\n");

export const incidentReportBody = (report: IncidentReport): string => {
    const id = String(report.shipmentId.value);
    if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n
        || (typeof report.shipmentId.value === "number" && !Number.isSafeInteger(report.shipmentId.value))) {
        throw new Error("Nieprawidłowy identyfikator przesyłki");
    }
    if (!Object.hasOwn(INCIDENT_CATEGORIES, report.category) || !Object.hasOwn(INCIDENT_SEVERITIES, report.severity)) {
        throw new Error("Wybierz rodzaj problemu i priorytet");
    }
    const description = report.description.trim();
    if (description.length > MAX_INCIDENT_TEXT || (report.category === "OTHER" && !description)) {
        throw new Error(report.category === "OTHER" && !description ? "Opisz problem" : "Opis może mieć maksymalnie 2000 znaków");
    }
    return `{"shipmentId":{"value":${id}},"category":${JSON.stringify(report.category)},"severity":${JSON.stringify(report.severity)},"description":${JSON.stringify(description || null)}}`;
};

export const incidentPhotoSize = (base64: string) => Math.floor(base64.length * 3 / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);

export const validateIncidentPhoto = (photo: IncidentPhoto): void => {
    if (!photo.base64.startsWith("/9j/") || !/^[A-Za-z0-9+/]+={0,2}$/.test(photo.base64)
        || photo.base64.length % 4 !== 0 || !Number.isFinite(Date.parse(photo.capturedAt))
        || !/^(file:\/\/|content:\/\/|data:image\/jpe?g;base64,)/.test(photo.uri)) {
        throw new Error("Nie można odczytać zdjęcia JPEG — zrób je ponownie");
    }
    if (incidentPhotoSize(photo.base64) > MAX_INCIDENT_PHOTO_BYTES) {
        throw new Error("Zdjęcie przekracza 5 MB — zrób je ponownie");
    }
};

export const incidentPhotoFilename = (incidentId: string, photo: IncidentPhoto) => {
    if (!/^\d+$/.test(incidentId)) {
        throw new Error("Nieprawidłowy identyfikator zgłoszenia");
    }
    return `incydent-${incidentId}-${new Date(photo.capturedAt).getTime()}.jpg`;
};

type IncidentClient = {
    shipmentIncidents(shipmentId: string, page: number): Promise<IncidentPage>;
    reportIncident(report: IncidentReport): Promise<IncidentId>;
    uploadIncidentPhoto(shipmentId: string, incidentId: string, photo: IncidentPhoto): Promise<void>;
};

const loadIncidentPages = async (fetchPage: (page: number) => Promise<IncidentPage>, inScope: (incident: Incident) => boolean,
                                  onPage?: (loaded: number, total: number) => void): Promise<Incident[]> => {
    const incidents = new Map<string, Incident>();
    for (let page = 0; ; page++) {
        const response = await fetchPage(page);
        if (!response || !Array.isArray(response.incidents) || response.page !== page
            || !Number.isSafeInteger(response.totalElements) || response.totalElements < 0) {
            throw new Error("Serwer zwrócił nieprawidłową stronę historii zgłoszeń. Odśwież dane przed wysłaniem.");
        }
        const previousCount = incidents.size;
        for (const incident of response.incidents) {
            if (!incident?.incidentId || !["number", "string"].includes(typeof incident.incidentId.value)
                || !inScope(incident)) {
                throw new Error("Nie potwierdzono przypisania zgłoszeń do wybranego zakresu.");
            }
            incidents.set(String(incident.incidentId.value), incident);
        }
        if (incidents.size > response.totalElements) {
            throw new Error("Lista zgłoszeń zmieniła się podczas odczytu. Odśwież historię przed wysłaniem.");
        }
        onPage?.(incidents.size, response.totalElements);
        if (incidents.size >= response.totalElements) { return [...incidents.values()]; }
        if (incidents.size === previousCount) {
            throw new Error("Historia zgłoszeń jest niepełna lub serwer powtarza stronę. Odśwież dane przed wysłaniem.");
        }
    }
};

export const loadShipmentIncidents = (client: Pick<IncidentClient, "shipmentIncidents">, shipmentId: string,
                                      onPage?: (loaded: number, total: number) => void): Promise<Incident[]> => loadIncidentPages(
    (page) => client.shipmentIncidents(shipmentId, page), (incident) => String(incident.shipmentId?.value) === shipmentId, onPage,
);

export const loadMyIncidents = (client: {myIncidents(page: number): Promise<IncidentPage>}, userId: string,
                                onPage?: (loaded: number, total: number) => void): Promise<Incident[]> => loadIncidentPages(
    (page) => client.myIncidents(page), (incident) => String(incident.assignee?.userId?.value) === userId, onPage,
);

export const submitIncidentReport = async (client: IncidentClient, report: IncidentReport, photo: IncidentPhoto | null,
                                           reportedId: string | null, onReported: (id: string) => void): Promise<string> => {
    incidentReportBody(report);
    if (photo) {
        validateIncidentPhoto(photo);
    }
    const id = reportedId || String((await client.reportIncident(report)).value);
    onReported(id);
    if (photo) {
        await client.uploadIncidentPhoto(String(report.shipmentId.value), id, photo);
    }
    return id;
};
