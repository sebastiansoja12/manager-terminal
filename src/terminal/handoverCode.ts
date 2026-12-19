import type {ScanItem, ScanMode, ScanOptions, TerminalResult} from "./types";

export const HANDOVER_OFFLINE_MESSAGE = "Brak połączenia. Pobierz podpis i nazwisko odbiorcy, aby wydać przesyłkę bez sprawdzenia kodu.";

const REJECTED_CODE_MESSAGES = ["Handover code is invalid", "Handover code has expired"];

export const recipientConfirmed = (options: ScanOptions): boolean =>
    Boolean(options.signature && options.recipientName.trim());

export const handoverCodeError = (raw: string, confirmedByRecipient: boolean): string | null => {
    const code = raw.trim();
    if (!code) {
        return confirmedByRecipient ? null : "Podaj kod doręczenia. Jeśli odbiorca go nie ma, pobierz podpis i nazwisko.";
    }
    return /^\d{6}$/.test(code) ? null : "Kod doręczenia musi mieć 6 cyfr.";
};

export const canQueueHandover = (options: ScanOptions, codeRequired: boolean): boolean =>
    !codeRequired || recipientConfirmed(options);

export const setHandoverCode = (items: ScanItem[], code: string, handoverCode: string): ScanItem[] =>
    items.map((item) => {
        if (item.code !== code) { return item; }
        const updated: ScanItem = {...item, handoverCode};
        if (!handoverCode) { delete updated.handoverCode; }
        return updated;
    });

export const handoverItemsForSend = (items: ScanItem[], codeRequired: boolean): ScanItem[] =>
    codeRequired ? items : items.map((item) => setHandoverCode([item], item.code, "")[0]);

export const keptHandoverCodes = (sent: ScanItem[], result: TerminalResult): string[] =>
    result.success ? [] : sent
        .filter((item) => !result.details.some((detail) => detail.code === item.code && detail.success))
        .map((item) => item.code);

export const keepRefusedHandovers = (pending: ScanItem[], sent: ScanItem[], result: TerminalResult): ScanItem[] => {
    const kept = new Set(keptHandoverCodes(sent, result));
    const sentCodes = new Set(sent.map((item) => item.code));
    return pending.flatMap((item) => {
        if (!sentCodes.has(item.code)) { return [item]; }
        if (!kept.has(item.code)) { return []; }
        const message = result.details.find((detail) => detail.code === item.code)?.message;
        const sentCode = sent.find((entry) => entry.code === item.code)?.handoverCode;
        return [message && REJECTED_CODE_MESSAGES.includes(message) && item.handoverCode === sentCode ? setHandoverCode([item], item.code, "")[0] : item];
    });
};

export const signatureHeldForCorrection = (codes: string[], keptCodes: string[]): boolean =>
    codes.length > 0 && codes.every((code) => keptCodes.includes(code));

export const settleHeldHandover = (held: string[], codes: string[]): {held: string[]; release: boolean} =>
    !held.length || signatureHeldForCorrection(codes, held) ? {held, release: false} : {held: [], release: true};

export const heldAfterSend = (mode: ScanMode, held: string[], keptCodes: string[]): string[] =>
    mode === "HANDOVER" ? keptCodes : held;
