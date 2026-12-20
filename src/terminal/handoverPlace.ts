import type {HandoverPlace, ScanOptions} from "./types";

export type HandoverRequirements = {
    handoverTokenRequired: boolean;
    allowNeighbourDelivery: boolean;
    allowSafePlaceDelivery: boolean;
};

export const HANDOVER_PLACE_LABELS: Record<HandoverPlace, string> = {
    RECIPIENT: "Odbiorca",
    NEIGHBOUR: "Sąsiad",
    SAFE_PLACE: "Bezpieczne miejsce",
};

export const allowedHandoverPlaces = (requirements: Partial<HandoverRequirements> | null): HandoverPlace[] => [
    "RECIPIENT",
    ...(requirements?.allowNeighbourDelivery === true ? ["NEIGHBOUR" as const] : []),
    ...(requirements?.allowSafePlaceDelivery === true ? ["SAFE_PLACE" as const] : []),
];

export const handoverPlaceOf = (options: ScanOptions): HandoverPlace => options.handoverPlace ?? "RECIPIENT";

// A place the operator no longer allows falls back to the recipient, so the courier never sends a refused place.
export const allowedHandoverPlace = (options: ScanOptions, allowed: HandoverPlace[]): HandoverPlace => {
    const place = handoverPlaceOf(options);
    return allowed.includes(place) ? place : "RECIPIENT";
};

// Neighbours and safe places do not know the recipient's handover code.
export const handoverCodeRequired = (tokenRequired: boolean, place: HandoverPlace): boolean =>
    tokenRequired && place === "RECIPIENT";

export const handoverSignatureRequired = (place: HandoverPlace, recipientSignatureRequired: boolean): boolean =>
    place === "NEIGHBOUR" || place === "RECIPIENT" && recipientSignatureRequired;

export const handoverConfirmationShown = (place: HandoverPlace): boolean => place !== "SAFE_PLACE";

// Matches the HandoverNote limit in the system's terminal XSD.
export const HANDOVER_NOTE_MAX_LENGTH = 200;

// The recipient learns from the note where the shipment is, so only a handover away from the recipient has one.
export const handoverNoteShown = (place: HandoverPlace): boolean => place !== "RECIPIENT";

// Nobody signs for a safe place, so the note is the only way the recipient finds the shipment.
export const handoverNoteRequired = (place: HandoverPlace): boolean => place === "SAFE_PLACE";
