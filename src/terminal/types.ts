export type ScanMode = "ACCEPT" | "COLLECT" | "PALLET" | "PALLET_UNLOAD" | "RETURN" | "REJECT" | "MISS" | "HANDOVER" | "OUT_FOR_DELIVERY";

export type DeviceInformation = {
    version: string;
    deviceId: string;
    responsibleUser: string;
    departmentCode: string;
    pairKey: string;
    deviceUserType: "MANAGER" | "SUPPLIER" | "WAREHOUSE";
    deviceType: string;
};

export type IdentificationMethod = "SCANNED" | "MANUAL";

export type ScanItem = {
    code: string;
    scannedAt: string;
    identificationMethod?: IdentificationMethod;
    returnToken?: string;
    handoverCode?: string;
    originalCode?: string | null;
};

export type HandoverPlace = "RECIPIENT" | "NEIGHBOUR" | "SAFE_PLACE";

export type ScanOptions = {
    supplierCode: string;
    rejectReason: string;
    returnToken: string;
    recipientName: string;
    signature: string;
    // Older stored options and queued handovers have no place: they went to the recipient.
    handoverPlace?: HandoverPlace;
    // Where a neighbour lives or where the shipment was left, passed on to the recipient.
    handoverNote?: string;
};

export type ResultDetail = {
    code: string;
    success: boolean;
    message: string | null;
    errorCode?: string;
    newTrackingNumber?: string | null;
};

export type TerminalResult = {
    mode: ScanMode;
    processId: string | null;
    success: boolean;
    details: ResultDetail[];
    summary: string | null;
    palletCode?: string | null;
};

export type HistoryEntry = TerminalResult & {
    id: string;
    sentAt: string;
    itemCount: number;
};
