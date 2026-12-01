import type {RouteAddress} from "./route";

export const MAX_ADDRESS_NOTE = 1000;
const STORAGE_PREFIX = "terminal.address-note.";
export type AddressNote = {address: RouteAddress; text: string; updatedAt: string};

export const readNoteAddress = (value: unknown): RouteAddress | null => {
    if (!value || typeof value !== "object" || Array.isArray(value)) { return null; }
    const fields = ["street", "postalCode", "city", "countryCode"] as const;
    const address = {} as RouteAddress;
    for (const field of fields) {
        const part = (value as RouteAddress)[field];
        if (part !== null && (typeof part !== "string" || part.length > 300 || /[\u0000-\u001f\u007f]/.test(part))) { return null; }
        address[field] = part?.normalize("NFC").trim().replace(/\s+/g, " ") || null;
    }
    return address.street && address.city ? address : null;
};
export const noteAddressFromParam = (value: unknown): RouteAddress | null => {
    if (typeof value !== "string" || value.length > 2000) { return null; }
    try { return readNoteAddress(JSON.parse(value)); } catch { return null; }
};
export const addressNotePrefix = (server: string, userId: string | number): string =>
    `${STORAGE_PREFIX}${JSON.stringify([server, String(userId)]).slice(0, -1)},`;
export const addressNoteKey = (server: string, userId: string | number, value: RouteAddress): string => {
    const address = readNoteAddress(value);
    if (!address) { throw new Error("Do wskazówek potrzebny jest potwierdzony adres z ulicą i miejscowością."); }
    const identity = [address.street, address.postalCode, address.city, address.countryCode].map((part) => part?.toLocaleLowerCase("pl-PL") || null);
    return `${STORAGE_PREFIX}${JSON.stringify([server, String(userId), identity])}`;
};
export const readAddressNote = (value: unknown, address?: RouteAddress): AddressNote | null => {
    if (value === null) { return null; }
    if (!value || typeof value !== "object") { throw new Error("Nie odczytano wskazówek zapisanych dla tego adresu."); }
    const note = value as AddressNote;
    const target = readNoteAddress(note.address);
    if (!target || typeof note.text !== "string" || !note.text.trim() || note.text.length > MAX_ADDRESS_NOTE
        || typeof note.updatedAt !== "string" || !Number.isFinite(Date.parse(note.updatedAt))) {
        throw new Error("Zapisane wskazówki mają nieprawidłowy format. Nie zostały nadpisane.");
    }
    if (address && addressNoteKey("", "", target) !== addressNoteKey("", "", address)) {
        throw new Error("Zapisane wskazówki dotyczą innego adresu.");
    }
    return {address: target, text: note.text, updatedAt: note.updatedAt};
};
export const buildAddressNote = (address: RouteAddress, text: string, updatedAt = new Date().toISOString()): AddressNote | null => {
    if (text.length > MAX_ADDRESS_NOTE) { throw new Error(`Wskazówki mogą mieć maksymalnie ${MAX_ADDRESS_NOTE} znaków.`); }
    return text.trim() ? readAddressNote({address, text: text.trim(), updatedAt}, address) : null;
};
export const addressNoteRevision = (note: AddressNote | null): string => JSON.stringify(note);
export const listAddressNotes = (entries: {key: string; value: unknown}[], server: string, userId: string | number) => {
    const notes: AddressNote[] = [];
    let invalidCount = 0;
    for (const entry of entries) {
        if (!entry.key.startsWith(addressNotePrefix(server, userId))) { continue; }
        try {
            const note = readAddressNote(entry.value);
            if (!note || entry.key !== addressNoteKey(server, userId, note.address)) { invalidCount++; continue; }
            notes.push(note);
        } catch { invalidCount++; }
    }
    notes.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return {notes, invalidCount};
};
const searchText = (value: string) => value.toLocaleLowerCase("pl-PL").normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
export const filterAddressNotes = (notes: AddressNote[], query: string): AddressNote[] => {
    const terms = searchText(query).trim().split(/\s+/).filter(Boolean);
    return notes.filter((note) => {
        const haystack = searchText([note.address.street, note.address.postalCode, note.address.city, note.address.countryCode, note.text].filter(Boolean).join(" "));
        return terms.every((term) => haystack.includes(term));
    });
};

export const persistAddressNote = async (address: RouteAddress, text: string, previous: AddressNote | null,
    storage: {read: () => Promise<unknown>; write: (note: AddressNote | null) => Promise<void>}, updatedAt = new Date().toISOString()): Promise<AddressNote | null> => {
    const target = readNoteAddress(address);
    if (!target) { throw new Error("Wybierz potwierdzony adres dostawy."); }
    const snapshot = buildAddressNote(target, text, updatedAt);
    const baseline = addressNoteRevision(previous);
    const latest = readAddressNote(await storage.read(), target);
    if (addressNoteRevision(latest) !== baseline) {
        throw new Error("Wskazówki zmieniły się od ich otwarcia. Zachowano Twój tekst. Odczytaj zapis ponownie przed zastąpieniem.");
    }
    await storage.write(snapshot);
    return snapshot;
};
