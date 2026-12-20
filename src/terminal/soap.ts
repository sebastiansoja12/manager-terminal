import {XMLParser} from "fast-xml-parser";
import type {DeviceInformation, ScanItem, ScanMode, ScanOptions, TerminalResult} from "./types";

export const TERMINAL_NAMESPACE = "http://warehouse.com/logistics/terminal";
const SOAP_ENVELOPE_NAMESPACE = "http://schemas.xmlsoap.org/soap/envelope/";

export class TerminalFaultError extends Error {
}

const escapeXml = (value: string) => value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const element = (name: string, value: string | null | undefined) =>
    value === null || value === undefined || value === "" ? "" : `<${name}>${escapeXml(value)}</${name}>`;

const deviceXml = (tag: string, device: DeviceInformation) =>
    `<${tag}>`
    + element("Version", device.version)
    + element("DeviceID", device.deviceId)
    + element("ResponsibleUser", device.responsibleUser)
    + element("DepartmentCode", device.departmentCode)
    + element("PairKey", device.pairKey)
    + element("DeviceUserType", device.deviceUserType)
    + element("DeviceType", device.deviceType)
    + `</${tag}>`;

const envelope = (body: string) =>
    `<?xml version="1.0" encoding="UTF-8"?>`
    + `<soapenv:Envelope xmlns:soapenv="${SOAP_ENVELOPE_NAMESPACE}">`
    + `<soapenv:Body>${body}</soapenv:Body>`
    + `</soapenv:Envelope>`;

const processRequest = (name: string, device: DeviceInformation, content: string) =>
    `<${name} xmlns="${TERMINAL_NAMESPACE}">`
    + deviceXml("DeviceInformation", device)
    + content
    + `</${name}>`;

// Return, reject and missed delivery carry delivery details; the manager resolves tracking numbers to shipments.
export const modeIsDeliveryProcess = (mode: ScanMode) => mode === "RETURN" || mode === "REJECT" || mode === "MISS";

export const modeIsPallet = (mode: ScanMode | null) => mode === "PALLET" || mode === "PALLET_UNLOAD";

export const modeIsSingleScan = (mode: ScanMode) => modeIsPallet(mode);

export const buildEnvelope = (mode: ScanMode,
                              device: DeviceInformation,
                              items: ScanItem[],
                              options: ScanOptions,
                              registeredOffline = false): string => {
    const department = device.departmentCode;
    const supplier = options.supplierCode.trim();
    switch (mode) {
        case "ACCEPT":
            return envelope(processRequest("AcceptRequest", device,
                `<AcceptDetails>`
                + items.map((item) => `<AcceptDetail>${element("TrackingNumber", item.code)}</AcceptDetail>`).join("")
                + `</AcceptDetails>`));
        case "COLLECT":
            return envelope(
                `<CollectRequest xmlns="${TERMINAL_NAMESPACE}">`
                + deviceXml("DeviceInformation", device)
                + `<CollectDetails>`
                + items.map((item) => `<CollectDetail>${element("TrackingNumber", item.code)}`
                    + `${item.identificationMethod ? element("IdentificationMethod", item.identificationMethod) : ""}</CollectDetail>`).join("")
                + `</CollectDetails>`
                + `</CollectRequest>`);
        case "HANDOVER":
            return envelope(
                `<HandoverRequest xmlns="${TERMINAL_NAMESPACE}">`
                + deviceXml("DeviceInformation", device)
                + `<HandoverDetails>`
                + element("RecipientName", options.recipientName.trim())
                + element("Signature", options.signature)
                + (registeredOffline ? element("RegisteredOffline", "true") : "")
                + (options.handoverPlace && options.handoverPlace !== "RECIPIENT"
                    ? element("HandoverPlace", options.handoverPlace) + element("HandoverNote", options.handoverNote?.trim())
                    : "")
                + items.map((item) => `<HandoverDetail>${element("TrackingNumber", item.code)}`
                    + `${element("IdentificationMethod", item.identificationMethod)}${element("HandoverCode", item.handoverCode?.trim())}</HandoverDetail>`).join("")
                + `</HandoverDetails>`
                + `</HandoverRequest>`);
        case "OUT_FOR_DELIVERY":
            return envelope(
                `<OutForDeliveryRequest xmlns="${TERMINAL_NAMESPACE}">`
                + deviceXml("DeviceInformation", device)
                + `<OutForDeliveryDetails>`
                + items.map((item) => `<OutForDeliveryDetail>${element("TrackingNumber", item.code)}</OutForDeliveryDetail>`).join("")
                + `</OutForDeliveryDetails>`
                + `</OutForDeliveryRequest>`);
        case "PALLET":
            return envelope(
                `<PalletScanRequest xmlns="${TERMINAL_NAMESPACE}">`
                + deviceXml("DeviceInformation", device)
                + element("PalletTrackingNumber", items[0]?.code)
                + `</PalletScanRequest>`);
        case "PALLET_UNLOAD":
            return envelope(
                `<PalletUnloadRequest xmlns="${TERMINAL_NAMESPACE}">`
                + deviceXml("DeviceInformation", device)
                + element("PalletTrackingNumber", items[0]?.code)
                + `</PalletUnloadRequest>`);
        case "REJECT":
            return envelope(processRequest("RejectRequest", device,
                `<DeliveryRejectDetails>`
                + items.map((item) => `<DeliveryRejectDetail>`
                    + element("TrackingNumber", item.code)
                    + element("SupplierCode", supplier)
                    + element("DeliveryStatus", "REJECTED")
                    + element("DepartmentCode", department)
                    + element("RejectReason", options.rejectReason.trim())
                    + `</DeliveryRejectDetail>`).join("")
                + `</DeliveryRejectDetails>`));
        case "RETURN":
            return envelope(processRequest("ReturnRequest", device,
                `<DeliveryReturnDetails>`
                + items.map((item) => `<DeliveryReturnDetail>`
                    + element("TrackingNumber", item.code)
                    + element("DeliveryStatus", "RETURN")
                    + element("DepartmentCode", department)
                    + element("SupplierCode", supplier)
                    + element("ReturnToken", (item.returnToken ?? options.returnToken).trim())
                    + `</DeliveryReturnDetail>`).join("")
                + `</DeliveryReturnDetails>`));
        case "MISS":
            return envelope(processRequest("MissedRequest", device,
                `<DeliveryMissedDetails>`
                + items.map((item) => `<DeliveryMissedDetail>`
                    + element("TrackingNumber", item.code)
                    + element("DeliveryStatus", "UNKNOWN")
                    + element("DepartmentCode", department)
                    + element("SupplierCode", supplier)
                    + `</DeliveryMissedDetail>`).join("")
                + `</DeliveryMissedDetails>`));
    }
};

const parser = new XMLParser({
    removeNSPrefix: true,
    ignoreAttributes: true,
    parseTagValue: false,
    trimValues: true,
    isArray: (name) => name.endsWith("ResponseDetail"),
});

type XmlNode = Record<string, unknown>;

const node = (value: unknown): XmlNode => (value && typeof value === "object" ? value as XmlNode : {});

const text = (parent: XmlNode, name: string): string | null => {
    const value = parent[name];
    if (value === undefined || value === null || typeof value === "object") {
        return null;
    }
    const trimmed = String(value).trim();
    return trimmed ? trimmed : null;
};

const list = (parent: XmlNode, wrapper: string, item: string): XmlNode[] => {
    const items = node(parent[wrapper])[item];
    return Array.isArray(items) ? items.map(node) : [];
};

const parseBody = (xml: string): XmlNode => {
    const document = node(parser.parse(xml));
    return node(node(document.Envelope).Body);
};

export const findFaultMessage = (xml: string): string | null => {
    if (!xml.trim().startsWith("<")) {
        return null;
    }
    try {
        const fault = node(parseBody(xml).Fault);
        if (!Object.keys(fault).length) {
            return null;
        }
        return text(fault, "faultstring") || text(node(fault.Reason), "Text") || "SOAP Fault";
    } catch {
        return null;
    }
};

export const PARCEL_RESPONSE_PREFIXES: Partial<Record<ScanMode, string>> = {
    ACCEPT: "Accept",
    COLLECT: "Collect",
    HANDOVER: "Handover",
    OUT_FOR_DELIVERY: "OutForDelivery",
};


const attemptMessage = (attempt: number, limit: number): string =>
    attempt >= limit ? `Próba ${attempt} z ${limit} — limit wyczerpany, przesyłka do zwrotu` : `Próba ${attempt} z ${limit}`;

export const parseEnvelope = (mode: ScanMode, xml: string): TerminalResult => {
    const faultMessage = findFaultMessage(xml);
    if (faultMessage) {
        throw new TerminalFaultError(faultMessage);
    }
    const body = parseBody(xml);

    const prefix = PARCEL_RESPONSE_PREFIXES[mode];
    if (prefix) {
        const response = node(body[`${prefix}Response`]);
        if (!Object.keys(response).length) {
            throw new TerminalFaultError(`Brak ${prefix}Response w odpowiedzi`);
        }
        const details = list(response, `${prefix}ResponseDetails`, `${prefix}ResponseDetail`).map((detail) => ({
            code: text(detail, "TrackingNumber") || "",
            success: text(detail, "Success") === "true",
            message: text(detail, "ErrorMessage"),
            ...(text(detail, "ErrorCode") ? {errorCode: text(detail, "ErrorCode") as string} : {}),
        }));
        return {
            mode,
            processId: text(response, "ProcessId"),
            success: text(response, "Success") === "true",
            details,
            summary: null,
        };
    }

    if (modeIsPallet(mode)) {
        const responseName = mode === "PALLET" ? "PalletScanResponse" : "PalletUnloadResponse";
        const response = node(body[responseName]);
        if (!Object.keys(response).length) {
            throw new TerminalFaultError(`Brak ${responseName} w odpowiedzi`);
        }
        const details = list(response, "PalletScanResponseDetails", "PalletScanResponseDetail").map((detail) => ({
            code: text(detail, "TrackingNumber") || "",
            success: text(detail, "Success") === "true",
            message: text(detail, "ErrorMessage") || text(detail, "ShipmentStatus"),
        }));
        const status = [
            text(response, "PalletStatus"),
            text(response, "AlreadyLoaded") === "true" ? "już załadowana" : null,
            text(response, "AlreadyUnloaded") === "true" ? "już rozładowana" : null,
            text(response, "ErrorMessage"),
        ].filter(Boolean).join(" · ");
        return {
            mode,
            processId: text(response, "ProcessId"),
            success: text(response, "Success") === "true",
            details,
            summary: `Paleta ${text(response, "PalletTrackingNumber") || ""}${status ? ` — ${status}` : ""}`,
            palletCode: text(response, "PalletTrackingNumber"),
        };
    }

    const responseName = mode === "REJECT" ? "RejectResponse" : mode === "RETURN" ? "ReturnResponse" : "MissedResponse";
    const response = node(body[responseName]);
    if (!Object.keys(response).length) {
        throw new TerminalFaultError(`Brak ${responseName} w odpowiedzi`);
    }
    const processId = text(response, "ProcessId");
    const success = text(response, "Success") === "true";

    if (mode === "REJECT") {
        const details = list(response, "DeliveryRejectResponseDetails", "DeliveryRejectResponseDetail")
            .map((detail) => {
                const code = text(detail, "TrackingNumber") || "";
                const returnedNumber = text(detail, "NewTrackingNumber");
                const replacement = returnedNumber && returnedNumber !== code ? returnedNumber : null;
                return {code, success: text(detail, "Success") !== "false",
                    message: text(detail, "ErrorMessage")
                        || (replacement ? `Nowa przesyłka ${replacement}` : text(detail, "DeliveryStatus")),
                    ...(replacement ? {newTrackingNumber: replacement} : {})};
            });
        return {mode, processId, success, details, summary: null};
    }

    if (mode === "RETURN") {
        const details = list(response, "DeliveryReturnResponseDetails", "DeliveryReturnResponseDetail")
            .map((detail) => {
                const code = text(detail, "TrackingNumber") || "";
                const returnedNumber = text(detail, "NewTrackingNumber");
                const replacement = returnedNumber && returnedNumber !== code ? returnedNumber : null;
                return {code, success: !text(detail, "ErrorMessage"),
                    message: text(detail, "ErrorMessage") || (replacement ? `Przesyłka zwrotna ${replacement}` : null)
                        || text(detail, "UpdateStatus") || text(detail, "DeliveryStatus"),
                    ...(replacement ? {newTrackingNumber: replacement} : {})};
            });
        return {mode, processId, success, details, summary: null};
    }

    const details = list(response, "DeliveryMissedResponseDetails", "DeliveryMissedResponseDetail").map((detail) => ({
        code: text(detail, "TrackingNumber") || "",
        success: true,
        message: attemptMessage(Number(text(detail, "DeliveryAttemptNumber")), Number(text(detail, "MaxDeliveryAttempts"))),
    }));
    return {mode, processId, success, details, summary: success ? "Zgłoszenie przyjęte" : text(response, "ErrorMessage")};
};
