export const ANNOUNCEMENT_SEVERITIES = {INFO: "Informacja", WARNING: "Ważne", CRITICAL: "Krytyczne"} as const;
export type Announcement = {id: string; title: string | null; message: string; severity: keyof typeof ANNOUNCEMENT_SEVERITIES; validFrom: string | null; validTo: string | null; updatedAt: string};
export type MaintenanceStatus = {enabled: boolean; message: string | null};
export type AnnouncementReads = Record<string, string>;
const isId = (value: string) => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
export const announcementTime = (value: unknown): number | null => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)) { return null; }
    const time = Date.parse(value.replace(/(\.\d{3})\d+(?=Z$)/, "$1"));
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19) ? time : null;
};
export const readAnnouncements = (value: unknown): Announcement[] => {
    if (!Array.isArray(value)) { throw new Error("Serwer nie zwrócił prawidłowej listy komunikatów."); }
    const ids = new Set<string>();
    return value.map((entry) => {
        if (!entry || typeof entry !== "object") { throw new Error("Nie odczytano treści komunikatu."); }
        const id = typeof entry.id === "number" && Number.isSafeInteger(entry.id) ? String(entry.id) : entry.id;
        if (typeof id !== "string" || !isId(id) || ids.has(id) || (entry.title !== null && (typeof entry.title !== "string" || entry.title.length > 200))
            || typeof entry.message !== "string" || !entry.message.trim() || entry.message.length > 2000
            || !Object.hasOwn(ANNOUNCEMENT_SEVERITIES, entry.severity) || announcementTime(entry.updatedAt) === null
            || (entry.validFrom !== null && announcementTime(entry.validFrom) === null) || (entry.validTo !== null && announcementTime(entry.validTo) === null)
            || (entry.validFrom !== null && entry.validTo !== null && announcementTime(entry.validFrom)! >= announcementTime(entry.validTo)!)) {
            throw new Error("Komunikat ma nieprawidłowy format. Odśwież listę, aby ponowić odczyt.");
        }
        ids.add(id);
        return {id, title: entry.title, message: entry.message, severity: entry.severity, validFrom: entry.validFrom, validTo: entry.validTo, updatedAt: entry.updatedAt};
    });
};
export const readMaintenanceStatus = (value: unknown): MaintenanceStatus => {
    if (!value || typeof value !== "object" || typeof (value as MaintenanceStatus).enabled !== "boolean"
        || ((value as MaintenanceStatus).message !== null && typeof (value as MaintenanceStatus).message !== "string")) {
        throw new Error("Nie odczytano stanu prac serwisowych.");
    }
    const status = value as MaintenanceStatus;
    return {enabled: status.enabled, message: status.message};
};
export const announcementReadsKey = (server: string, userId: string | number): string => `terminal.announcement-reads.${JSON.stringify([server, String(userId)])}`;
export const readAnnouncementReads = (value: unknown): AnnouncementReads => {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.entries(value).some(([id, version]) => !isId(id) || announcementTime(version) === null)) {
        throw new Error("Nie odczytano lokalnego stanu przeczytania komunikatów.");
    }
    return {...value} as AnnouncementReads;
};
export const announcementIsRead = (notice: Announcement, reads: AnnouncementReads): boolean => reads[notice.id] === notice.updatedAt;
export const toggleAnnouncementRead = (notices: Announcement[], reads: AnnouncementReads, selected: Announcement): AnnouncementReads => {
    if (!notices.some((notice) => notice.id === selected.id && notice.updatedAt === selected.updatedAt)) { throw new Error("Komunikat został zmieniony. Odśwież listę."); }
    const next = Object.fromEntries(notices.filter((notice) => announcementIsRead(notice, reads)).map((notice) => [notice.id, notice.updatedAt]));
    if (announcementIsRead(selected, reads)) { delete next[selected.id]; } else { next[selected.id] = selected.updatedAt; }
    return next;
};
export const filterAnnouncements = (notices: Announcement[], reads: AnnouncementReads | null, query: string, unreadOnly: boolean): Announcement[] => {
    const text = (value: string) => value.toLocaleLowerCase("pl-PL").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
    const terms = text(query.trim()).split(/\s+/).filter(Boolean);
    const priority = {INFO: 0, WARNING: 1, CRITICAL: 2};
    return notices.filter((notice) => (!unreadOnly || reads === null || !announcementIsRead(notice, reads))
        && terms.every((term) => text(`${notice.title || ""} ${notice.message} ${ANNOUNCEMENT_SEVERITIES[notice.severity]}`).includes(term)))
        .sort((a, b) => priority[b.severity] - priority[a.severity] || announcementTime(b.updatedAt)! - announcementTime(a.updatedAt)!);
};
