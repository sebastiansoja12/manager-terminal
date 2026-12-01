export type DiagnosticCheck = {name: string; state: "ok" | "error"; detail: string; durationMs: number; checkedAt: string};
export type DiagnosticSummary = {
    appVersion: string; platform: string; system: string; model: string;
    serverUrl: string; deviceId: string | null; departmentCode: string | null;
    sessionExpiresAt: string | null; updateRequired: boolean;
    pendingCount: number; queuedCount: number; blockedBatches: number; gpsBuffered: number; checks: DiagnosticCheck[];
    outboxPaused?: boolean;
};
export const diagnosticServerUrl = (value: string): string => {
    try {
        const url = new URL(value);
        return ["http:", "https:"].includes(url.protocol) ? `${url.protocol}//${url.host}${url.pathname}` : "Nieprawidłowy adres serwera";
    } catch { return "Nieprawidłowy adres serwera"; }
};
export const diagnosticStorageCheck = async (storage: {
    write(key: string, value: unknown, failOnError: boolean): Promise<void>;
    read(key: string, fallback: unknown): Promise<unknown>;
}, key: string): Promise<void> => {
    const marker = "manager-terminal-storage-check";
    await storage.write(key, marker, true);
    try {
        if (await storage.read(key, null) !== marker) { throw new Error("Nie odczytano zapisanej wartości kontrolnej"); }
    } finally { await storage.write(key, null, true); }
};
export const diagnosticReport = (summary: DiagnosticSummary, now = new Date()) => [
    "Manager Terminal — diagnostyka", `Utworzono: ${now.toLocaleString("pl-PL")}`,
    `Wersja: ${summary.appVersion}`, `Platforma: ${summary.platform}`, `System: ${summary.system}`, `Model: ${summary.model}`,
    `Serwer: ${diagnosticServerUrl(summary.serverUrl)}`, `Urządzenie: ${summary.deviceId || "nieaktywowane"}`,
    `Oddział: ${summary.departmentCode || "brak"}`, `Sesja ważna do: ${summary.sessionExpiresAt || "brak"}`,
    `Aktualizacja wymagana: ${summary.updateRequired ? "tak" : "nie"}`,
    `Skany robocze: ${summary.pendingCount}`, `Kody w kolejce: ${summary.queuedCount}`, `Zablokowane wysyłki: ${summary.blockedBatches}`,
    ...(summary.outboxPaused === undefined ? [] : [`Automatyczne ponawianie kolejki: ${summary.outboxPaused ? "wstrzymane" : "włączone"}`]),
    `Pozycje GPS w buforze: ${summary.gpsBuffered}`,
    ...summary.checks.map((check) => `${check.name}: ${check.state === "ok" ? "OK" : "BŁĄD"} — ${check.detail} (${check.durationMs} ms, ${check.checkedAt})`),
    "Raport nie zawiera klucza parowania, podpisów, tokenów zwrotu ani listy kodów paczek.",
].join("\n");
