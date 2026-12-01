import type {AttemptStatus, DeliveryStep} from "./deliveries";

export type DeliveryDraft = {attemptStatus: AttemptStatus | null; attemptComment: string; stepComment: string; stepNumber: number | null; updatedAt?: string | null};
export const emptyDeliveryDraft = (): DeliveryDraft => ({attemptStatus: null, attemptComment: "", stepComment: "", stepNumber: null});
const parseDeliveryDraft = (value: unknown): DeliveryDraft | null => {
    if (!value || typeof value !== "object") { return null; }
    const draft = value as DeliveryDraft;
    if ((draft.attemptStatus !== null && draft.attemptStatus !== "DELIVERY" && draft.attemptStatus !== "UNAVAILABLE")
        || typeof draft.attemptComment !== "string" || draft.attemptComment.length > 500
        || typeof draft.stepComment !== "string" || draft.stepComment.length > 500
        || (draft.stepNumber !== null && (!Number.isInteger(draft.stepNumber) || draft.stepNumber < 0))
        || (draft.updatedAt != null && (typeof draft.updatedAt !== "string" || !Number.isFinite(Date.parse(draft.updatedAt))))) {
        return null;
    }
    return {attemptStatus: draft.attemptStatus, attemptComment: draft.attemptComment, stepComment: draft.stepComment, stepNumber: draft.stepNumber,
        ...(draft.updatedAt ? {updatedAt: draft.updatedAt} : {})};
};
export const readDeliveryDraft = (value: unknown): DeliveryDraft => parseDeliveryDraft(value) || emptyDeliveryDraft();
export const deliveryDraftIsEmpty = (draft: DeliveryDraft) => !draft.attemptStatus && !draft.attemptComment.trim() && !draft.stepComment.trim();
export const draftCommentStep = (draft: DeliveryDraft, steps: DeliveryStep[]): DeliveryStep | null => {
    if (draft.stepNumber !== null) { return steps.find((step) => step.stepNumber === draft.stepNumber) || null; }
    if (draft.stepComment.trim()) { return null; }
    return steps.reduce<DeliveryStep | null>((latest, step) => !latest || step.stepNumber > latest.stepNumber ? step : latest, null);
};

export const deliveryDraftKey = (serverUrl: string, userId: number | string, deliveryId: string) => `terminal.delivery-draft.${JSON.stringify([serverUrl, userId, deliveryId])}`;
export const deliveryDraftPrefix = (serverUrl: string, userId: number | string) => `terminal.delivery-draft.${JSON.stringify([serverUrl, userId]).slice(0, -1)},`;

export const listDeliveryDrafts = (entries: {key: string; value: unknown}[], serverUrl: string, userId: number | string) => {
    const drafts: {deliveryId: string; draft: DeliveryDraft}[] = [];
    let invalidCount = 0;
    const prefix = deliveryDraftPrefix(serverUrl, userId);
    for (const entry of entries) {
        if (!entry.key.startsWith(prefix)) { continue; }
        try {
            const scope = JSON.parse(entry.key.slice("terminal.delivery-draft.".length));
            if (!Array.isArray(scope) || scope.length !== 3 || scope[0] !== serverUrl || String(scope[1]) !== String(userId)
                || typeof scope[2] !== "string" || !scope[2].trim()) { invalidCount++; continue; }
            const draft = parseDeliveryDraft(entry.value);
            if (!draft) { invalidCount++; continue; }
            if (!deliveryDraftIsEmpty(draft)) { drafts.push({deliveryId: scope[2], draft}); }
        } catch { invalidCount++; }
    }
    drafts.sort((left, right) => (Date.parse(right.draft.updatedAt || "") || 0) - (Date.parse(left.draft.updatedAt || "") || 0)
        || left.deliveryId.localeCompare(right.deliveryId));
    return {drafts, invalidCount};
};

export const DELIVERY_ATTEMPT_TEMPLATES = [
    "Brak dostępu do budynku", "Nieprawidłowy lub niepełny adres", "Nie udało się nawiązać kontaktu z odbiorcą",
    "Odbiorca prosi o ponowną próbę", "Brak możliwości bezpiecznego zatrzymania pojazdu", "Paczka zabrana na trasę",
] as const;
export const appendAttemptTemplate = (current: string, template: string): string => {
    const text = template.trim();
    if (!text || current.split(/\r?\n/).some((line) => line.trim() === text)) { return current; }
    const result = current.trimEnd() ? `${current.trimEnd()}\n${text}` : text;
    if (result.length > 500) { throw new Error("Szablon przekroczyłby limit 500 znaków. Skróć opis przed dodaniem."); }
    return result;
};
