import type {HistoryEntry, ScanItem, ScanMode, ScanOptions, TerminalResult} from "./types";

// A batch that could not reach the manager (no network / timeout). It keeps its own copy of
// the options (reject reason, return token, signature…) so it can be re-sent later unchanged.
export type OutboxEntry = {
    id: string;
    mode: ScanMode;
    items: ScanItem[];
    options: ScanOptions;
    queuedAt: string;
    attempts: number;
    lastAttemptAt: string | null;
    lastError: string | null;
    // Set when the manager answered with an error that a retry will not fix (fault, expired session).
    blocked: boolean;
};

export const SCAN_REQUIRED_MESSAGE = "Wydanie odrzucone: przesyłka wymaga skanu.";

export const RETRY_INTERVAL_MS = 30_000;

type ErrorWithStatus = {status?: unknown; name?: unknown};

// ManagerClient reports connection problems and timeouts as ApiError with status 0; 502-504 mean the server is temporarily unavailable.
export const isTransientSendError = (error: unknown): boolean => {
    if (!error || typeof error !== "object") {
        return false;
    }
    const {status, name} = error as ErrorWithStatus;
    if (name === "TerminalFaultError") {
        return false;
    }
    return status === 0 || status === 502 || status === 503 || status === 504;
};

export const createOutboxEntry = (mode: ScanMode, items: ScanItem[], options: ScanOptions, error: string, now = new Date()): OutboxEntry => ({
    id: `${now.getTime()}-${mode}`,
    mode,
    items,
    options: {...options},
    queuedAt: now.toISOString(),
    attempts: 1,
    lastAttemptAt: now.toISOString(),
    lastError: error,
    blocked: false,
});

export const outboxItemCount = (outbox: OutboxEntry[]) => outbox.reduce((total, entry) => total + entry.items.length, 0);

export const retryableEntries = (outbox: OutboxEntry[]) => outbox.filter((entry) => !entry.blocked);

export const readOutboxPause = (value: unknown): boolean => {
    if (typeof value !== "boolean") { throw new Error("Nie odczytano ustawienia automatycznej wysyłki."); }
    return value;
};

export const retryQueuedEntries = async (queue: OutboxEntry[], actions: {
    shouldPause(): boolean;
    send(entry: OutboxEntry): Promise<TerminalResult>;
    sent(entry: OutboxEntry, result: TerminalResult): void;
    failed(entry: OutboxEntry, error: unknown, transient: boolean, attemptedAt: string): void;
}): Promise<void> => {
    for (const entry of queue) {
        if (actions.shouldPause()) { return; }
        const attemptedAt = new Date().toISOString();
        let result: TerminalResult;
        try { result = await actions.send(entry); }
        catch (error) {
            const transient = isTransientSendError(error);
            actions.failed(entry, error, transient, attemptedAt);
            if (transient) { return; }
            continue;
        }
        actions.sent(entry, result);
    }
};

// Queued handovers stay in the queue with their own signature; on the list they could get another recipient's.
export const outboxAfterSend = (outbox: OutboxEntry[], sent: OutboxEntry, kept: ScanItem[], unscanned: ScanItem[]): OutboxEntry[] =>
    outbox.flatMap((entry) => {
        if (entry.id !== sent.id) { return [entry]; }
        if (sent.mode !== "HANDOVER") { return []; }
        // The shipment is already with the recipient, so only the courier may decide to drop it.
        const refused = {...entry, id: kept.length ? `${entry.id}-unscanned` : entry.id, items: unscanned, blocked: true, lastError: SCAN_REQUIRED_MESSAGE};
        return [...(kept.length ? [{...entry, items: kept}] : []), ...(unscanned.length ? [refused] : [])];
    });

export const outboxOptionRows = (entry: OutboxEntry): {label: string; value: string}[] => {
    const rows: {label: string; value: string}[] = [];
    const options = entry.options;
    if (entry.mode === "RETURN" || entry.mode === "REJECT" || entry.mode === "MISS") {
        rows.push({label: "Kod dostawcy", value: options.supplierCode.trim() || "Nie podano"});
    }
    if (entry.mode === "RETURN") { rows.push({label: "Token zwrotu", value: entry.items.every((item) => (item.returnToken ?? options.returnToken).trim()) ? "Zapisany — wartość ukryta" : "Nie podano"}); }
    if (entry.mode === "REJECT") { rows.push({label: "Powód odmowy", value: options.rejectReason.trim() || "Nie podano"}); }
    if (entry.mode === "HANDOVER") {
        if (options.handoverPlace === "NEIGHBOUR") { rows.push({label: "Miejsce wydania", value: "Sąsiad"}); }
        if (options.handoverPlace === "SAFE_PLACE") { rows.push({label: "Miejsce wydania", value: "Bezpieczne miejsce"}); }
        rows.push({label: options.handoverPlace === "NEIGHBOUR" ? "Sąsiad" : "Odbiorca", value: options.recipientName.trim() || "Nie podano"});
        if ((options.handoverPlace ?? "RECIPIENT") !== "RECIPIENT" && options.handoverNote?.trim()) {
            rows.push({label: "Notatka dla odbiorcy", value: options.handoverNote.trim()});
        }
        rows.push({label: "Podpis", value: options.signature ? "Zapisany" : "Brak"});
        if (entry.items.some((item) => item.handoverCode)) {
            rows.push({label: "Kod doręczenia", value: entry.items.every((item) => item.handoverCode) ? "Zapisany — wartość ukryta" : "Zapisany częściowo — wartość ukryta"});
        }
    }
    return rows;
};

export const outboxReport = (entries: OutboxEntry[], context: {totalBatches: number; paused: boolean}, now = new Date()) => [
    "Manager Terminal — kolejka oczekujących operacji", `Utworzono: ${now.toLocaleString("pl-PL")}`,
    `Automatyczne ponawianie: ${context.paused ? "wstrzymane" : "włączone"}`,
    `Wybrane wysyłki: ${entries.length}/${context.totalBatches}`, `Kody w wybranych wysyłkach: ${outboxItemCount(entries)}`,
    ...entries.flatMap((entry) => [
        `Wysyłka ${entry.id} · ${entry.mode} · ${entry.blocked ? "wymaga uwagi" : "oczekuje"}`,
        `Dodano: ${entry.queuedAt} · Próby: ${entry.attempts} · Ostatnia próba: ${entry.lastAttemptAt || "brak daty"}`,
        ...entry.items.map((item) => `- ${item.code}`),
    ]),
    "Raport obejmuje całe wybrane wysyłki. Nie zawiera podpisów, danych odbiorcy, tokenów ani szczegółów błędów.",
].join("\n");

export const isScanQueued = (outbox: OutboxEntry[], mode: ScanMode, code: string) => Boolean(code.trim()) && outbox
    .some((entry) => entry.mode === mode && entry.items.some((item) => item.code.trim() === code.trim()));

export const canRestoreOutboxEntry = (entry: OutboxEntry, handoverTokenRequired: boolean): boolean =>
    // Only a handover to the recipient needs a code; neighbours and safe places never carry one.
    !(entry.mode === "HANDOVER" && handoverTokenRequired && (entry.options.handoverPlace ?? "RECIPIENT") === "RECIPIENT");

export const restoreOutboxBatch = (pending: Record<ScanMode, ScanItem[]>, entry: OutboxEntry, retrying: boolean, handoverCodeRequired: boolean) => {
    if (retrying || !canRestoreOutboxEntry(entry, handoverCodeRequired) || Object.values(pending).some((items) => items.length > 0)) { return null; }
    return {pending: {...pending, [entry.mode]: [...entry.items].reverse()}, options: {...entry.options}};
};

export type LocalHistorySearch = {query: string; mode: ScanMode | "ALL"; period: "ALL" | "TODAY" | "WEEK"};
export const localHistorySearchText = (text: string) => text.toLocaleLowerCase("pl-PL").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
export const filterLocalOperations = (history: HistoryEntry[], outbox: OutboxEntry[], search: LocalHistorySearch, now = new Date()) => {
    const query = localHistorySearchText(search.query.trim());
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (search.period === "WEEK" ? 6 : 0)).getTime();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const matches = (mode: ScanMode, timestamp: string, values: (string | null)[]) => {
        const time = Date.parse(timestamp);
        return (search.mode === "ALL" || search.mode === mode)
            && (search.period === "ALL" || time >= start && time < end)
            && (!query || localHistorySearchText([mode, ...values].filter(Boolean).join(" ")).includes(query));
    };
    return {
        history: history.filter((entry) => matches(entry.mode, entry.sentAt, [entry.processId, entry.summary, entry.palletCode || null, ...entry.details.flatMap((detail) => [detail.code, detail.message, detail.newTrackingNumber || null])])),
        outbox: outbox.filter((entry) => matches(entry.mode, entry.queuedAt, [entry.lastError, ...entry.items.map((item) => item.code)])),
    };
};

const sameDay = (iso: string, now: Date) => {
    const date = new Date(iso);
    return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
};

export type DayStats = {
    sent: number;
    delivered: number;
    failed: number;
    batches: number;
};

// Counts today's items from local send history (only what was sent from this phone).
export const dayStats = (history: HistoryEntry[], now = new Date()): DayStats => history
    .filter((entry) => sameDay(entry.sentAt, now))
    .reduce<DayStats>((stats, entry) => {
        const failed = entry.details.length
            ? entry.details.filter((detail) => !detail.success).length
            : entry.success ? 0 : entry.itemCount;
        const succeeded = Math.max(entry.itemCount - failed, 0);
        return {
            sent: stats.sent + succeeded,
            delivered: stats.delivered + (entry.mode === "HANDOVER" ? succeeded : 0),
            failed: stats.failed + failed,
            batches: stats.batches + 1,
        };
    }, {sent: 0, delivered: 0, failed: 0, batches: 0});

export type HistoryStatus = "ok" | "partial" | "error";

export const historyStatus = (entry: HistoryEntry): HistoryStatus => {
    if (entry.success) {
        return "ok";
    }
    const failed = entry.details.filter((detail) => !detail.success).length;
    return entry.details.length && failed < entry.details.length ? "partial" : "error";
};
