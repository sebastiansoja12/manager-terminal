import type {IdentificationMethod, ScanItem, TerminalResult} from "./types";

export const confirmByScan = (items: ScanItem[], code: string, method: IdentificationMethod): ScanItem[] =>
    method === "SCANNED" && items.some((item) => item.code === code && item.identificationMethod !== "SCANNED")
        ? items.map((item) => item.code === code ? {...item, identificationMethod: method} : item)
        : items;

export type CodeEntry = {value: string; startedAt: number; changedAt: number; manual: boolean};

export const EMPTY_ENTRY: CodeEntry = {value: "", startedAt: 0, changedAt: 0, manual: false};

// Hardware scanners in keyboard mode send a character every few milliseconds; people need far longer per key.
const SCANNER_MS_PER_CHARACTER = 50;

export const trackEntry = (entry: CodeEntry, value: string, onScreenKeyboard: boolean, now = Date.now()): CodeEntry =>
    !value ? EMPTY_ENTRY : {
        value,
        startedAt: entry.value ? entry.startedAt : now,
        changedAt: now,
        manual: entry.manual || onScreenKeyboard || value.length < entry.value.length,
    };

export const entryMethod = (entry: CodeEntry): IdentificationMethod =>
    entry.manual || entry.value.length < 2
        || (entry.changedAt - entry.startedAt) / (entry.value.length - 1) > SCANNER_MS_PER_CHARACTER
        ? "MANUAL" : "SCANNED";

// The manager refuses valid scans together with an invalid one; they stay on the list, so nobody scans them again.
export const rejectedWithRequest = (sent: ScanItem[], result: TerminalResult): ScanItem[] =>
    sent.filter((item) =>
        result.details.some((detail) => detail.code === item.code && detail.errorCode === "REQUEST_REJECTED"));

export const refusedWithoutScan = (sent: ScanItem[], result: TerminalResult): ScanItem[] =>
    sent.filter((item) =>
        result.details.some((detail) => detail.code === item.code && detail.errorCode === "SCAN_REQUIRED"));

export const unscannedCodes = (items: ScanItem[]): string[] =>
    items.filter((item) => item.identificationMethod === "MANUAL").map((item) => item.code);
