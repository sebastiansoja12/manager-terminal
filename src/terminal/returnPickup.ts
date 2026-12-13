import type {ScanItem} from "./types";

export type LabelParty = {name: string; street: string; postalCode: string; city: string; countryCode: string};

export type ReturnPickup = {
    originalTrackingNumber: string;
    returnShipmentId: {value: number};
    returnTrackingNumber: string;
    label: {sender: LabelParty; recipient: LabelParty; barcodeValue: string};
};

export const normalizeReturnToken = (raw: string): string | null => {
    const token = raw.trim();
    return /^\d{6}$/.test(token) ? token : null;
};

export const returnPickupLookupBody = (scannedCode: string | null, token: string, deviceId: string): string =>
    JSON.stringify({trackingNumber: scannedCode, returnToken: token, deviceId});

export const addReturnPickup = (items: ScanItem[], pickup: ReturnPickup, token: string, scannedAt: string): ScanItem[] =>
    items.some((item) => item.code === pickup.returnTrackingNumber)
        ? items
        : [...items, {code: pickup.returnTrackingNumber, scannedAt, originalCode: pickup.originalTrackingNumber, returnToken: token}];
