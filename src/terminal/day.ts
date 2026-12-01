import type {OutboxEntry} from "./outbox";
import type {ScanItem, ScanMode} from "./types";
import type {Delivery} from "./deliveries";

export type LocalWorkSummary = {
    pendingCount: number;
    pendingModes: {mode: ScanMode; count: number}[];
    queueBatches: number;
    queuedCount: number;
    blockedBatches: number;
    retrying: boolean;
    canFinish: boolean;
};

export const summarizeLocalWork = (pending: Partial<Record<ScanMode, ScanItem[]>>, outbox: OutboxEntry[], retrying: boolean): LocalWorkSummary => {
    const pendingModes = (Object.entries(pending) as [ScanMode, ScanItem[]][])
        .filter(([, items]) => items.length > 0).map(([mode, items]) => ({mode, count: items.length}));
    const pendingCount = pendingModes.reduce((count, entry) => count + entry.count, 0);
    return {
        pendingCount, pendingModes, queueBatches: outbox.length,
        queuedCount: outbox.reduce((count, entry) => count + entry.items.length, 0),
        blockedBatches: outbox.filter((entry) => entry.blocked).length,
        retrying, canFinish: pendingCount === 0 && outbox.length === 0 && !retrying,
    };
};

export const summarizeOpenDeliveries = (deliveries: Delivery[], now = new Date()) => {
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const scheduledLater = deliveries.filter((delivery) => delivery.plannedAt && new Date(delivery.plannedAt).getTime() >= tomorrow).length;
    return {
        total: deliveries.length, outstandingToday: deliveries.length - scheduledLater, scheduledLater,
        returns: deliveries.filter((delivery) => delivery.type === "RETURN" || delivery.deliveryStatus === "RETURN").length,
        pallets: deliveries.filter((delivery) => delivery.targetType === "PALLET").length,
    };
};

export const finishOperatorDay = async (actions: {
    getWork: () => LocalWorkSummary;
    stopTracking: () => Promise<boolean>;
    logout: () => Promise<void>;
}): Promise<void> => {
    const requireEmptyQueues = () => {
        if (!actions.getWork().canFinish) {
            throw new Error("Przed wylogowaniem wyślij lub wyjaśnij wszystkie skany i operacje z kolejki.");
        }
    };
    requireEmptyQueues();
    if (!await actions.stopTracking()) {
        throw new Error("Nie udało się potwierdzić zakończenia trasy GPS. Pozostajesz zalogowany — spróbuj ponownie.");
    }
    requireEmptyQueues();
    await actions.logout();
};

export const daySummaryReport = (data: {
    stats: {sent: number; delivered: number; failed: number}; historyLimit: number; local: LocalWorkSummary;
    open: ReturnType<typeof summarizeOpenDeliveries> | null; updatedAt: string | null;
    gps: {active: boolean; buffered: number} | null;
    draftNotes?: number | null;
    incidentDrafts?: {total: number; reviewRequired: number} | null;
    outboxPaused?: boolean;
    assignedIncidents?: {active: number; critical: number; loadedAt: string} | null;
}, now = new Date()) => [
    "Manager Terminal — podsumowanie dnia", `Utworzono: ${now.toLocaleString("pl-PL")}`,
    `Dzisiejsze wyniki z maksymalnie ${data.historyLimit} ostatnich operacji tego terminala, również innych operatorów:`,
    `Wysłane: ${data.stats.sent}`, `Doręczone: ${data.stats.delivered}`, `Zarejestrowane błędy: ${data.stats.failed}`,
    `Skany robocze ze wszystkich dni: ${data.local.pendingCount}`, `Kody w kolejce: ${data.local.queuedCount}`,
    `Wysyłki w kolejce: ${data.local.queueBatches}`, `Wymagające uwagi: ${data.local.blockedBatches}`,
    ...(data.outboxPaused === undefined ? [] : [`Automatyczne ponawianie kolejki: ${data.outboxPaused ? "wstrzymane" : "włączone"}`]),
    `Robocze notatki: ${data.draftNotes == null ? "nie odczytano liczby" : data.draftNotes}`,
    data.incidentDrafts ? `Robocze komentarze zgłoszeń: ${data.incidentDrafts.total}, wymagają sprawdzenia historii: ${data.incidentDrafts.reviewRequired}`
        : "Robocze komentarze zgłoszeń: nie odczytano liczby",
    ...(data.assignedIncidents ? [`Przypisane zgłoszenia — odczyt: ${data.assignedIncidents.loadedAt}`,
        `Aktywne przypisane sprawy: ${data.assignedIncidents.active}`, `Krytyczne aktywne sprawy: ${data.assignedIncidents.critical}`]
        : ["Przypisane zgłoszenia: nie zweryfikowano"]),
    data.local.retrying ? "Trwa ponawianie wysyłki" : "Brak trwającego ponowienia wysyłki",
    ...(data.open ? [`Dostawy z: ${data.updatedAt || "brak godziny odczytu"}`, `Otwarte dostawy: ${data.open.total}`,
        `Dziś lub bez terminu: ${data.open.outstandingToday}`, `Zaplanowane później: ${data.open.scheduledLater}`,
        `Zwroty: ${data.open.returns}`, `Palety: ${data.open.pallets}`] : ["Otwarte dostawy: nie zweryfikowano na serwerze"]),
    data.gps ? `GPS: ${data.gps.active ? "trasa aktywna" : "brak aktywnej trasy"}, pozycje w buforze: ${data.gps.buffered}` : "GPS: nie odczytano stanu lokalnego",
    "Raport lokalny nie jest pełnym rozliczeniem pracy kuriera. Nie kończy sesji ani dostaw.",
].join("\n");
