import assert from "node:assert/strict";
import {test} from "node:test";
import {buildEnvelope, findFaultMessage, modeIsDeliveryProcess, parseEnvelope, TerminalFaultError} from "./soap.ts";
import type {DeviceInformation, ScanOptions} from "./types.ts";

const device: DeviceInformation = {
    version: "1.3.0",
    deviceId: "SC:abc",
    responsibleUser: "warehouse.user",
    departmentCode: "KT1",
    pairKey: "key&<1>",
    deviceUserType: "SUPPLIER",
    deviceType: "SCANNER",
};
const options: ScanOptions = {supplierCode: "SUP-01", rejectReason: "Uszkodzona", returnToken: "12345", recipientName: "", signature: ""};
const items = [{code: "FTM-1", scannedAt: ""}, {code: "FTM-2", scannedAt: ""}];

const wrap = (body: string) =>
    `<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/"><SOAP-ENV:Header/><SOAP-ENV:Body>${body}</SOAP-ENV:Body></SOAP-ENV:Envelope>`;

test("collect envelope contains device and tracking numbers with escaped values", () => {
    const xml = buildEnvelope("COLLECT", device, items, options);
    assert.match(xml, /<CollectRequest xmlns="http:\/\/warehouse.com\/logistics\/terminal">/);
    assert.match(xml, /<DeviceInformation><Version>1.3.0<\/Version><DeviceID>SC:abc<\/DeviceID>/);
    assert.match(xml, /<PairKey>key&amp;&lt;1&gt;<\/PairKey>/);
    assert.match(xml, /<CollectDetail><TrackingNumber>FTM-1<\/TrackingNumber><\/CollectDetail><CollectDetail><TrackingNumber>FTM-2/);
});

test("collect envelope tells how each shipment was identified", () => {
    const xml = buildEnvelope("COLLECT", device, [
        {code: "FTM-1", scannedAt: "", identificationMethod: "SCANNED"},
        {code: "FTM-2", scannedAt: "", identificationMethod: "MANUAL"},
    ], options);
    assert.match(xml, /<TrackingNumber>FTM-1<\/TrackingNumber><IdentificationMethod>SCANNED<\/IdentificationMethod><\/CollectDetail>/);
    assert.match(xml, /<TrackingNumber>FTM-2<\/TrackingNumber><IdentificationMethod>MANUAL<\/IdentificationMethod><\/CollectDetail>/);
});

test("handover envelope tells how each shipment was identified, before the code as in the XSD", () => {
    const xml = buildEnvelope("HANDOVER", device, [
        {code: "FTM-1", scannedAt: "", identificationMethod: "SCANNED", handoverCode: "123456"},
        {code: "FTM-2", scannedAt: "", identificationMethod: "MANUAL"},
    ], options);
    assert.match(xml, /<TrackingNumber>FTM-1<\/TrackingNumber><IdentificationMethod>SCANNED<\/IdentificationMethod><HandoverCode>123456<\/HandoverCode><\/HandoverDetail>/);
    assert.match(xml, /<TrackingNumber>FTM-2<\/TrackingNumber><IdentificationMethod>MANUAL<\/IdentificationMethod><\/HandoverDetail>/);
});

test("reject envelope follows RejectRequest element order from XSD", () => {
    const xml = buildEnvelope("REJECT", device, [{code: "PL0000000001", scannedAt: ""}], options);
    assert.match(xml, /<RejectRequest xmlns="http:\/\/warehouse.com\/logistics\/terminal"><DeviceInformation>/);
    assert.match(xml, /<\/DeviceInformation><DeliveryRejectDetails><DeliveryRejectDetail>/);
    assert.doesNotMatch(xml, /ProcessType|TerminalRequest/);
    assert.match(xml, /<DeliveryRejectDetail><TrackingNumber>PL0000000001<\/TrackingNumber><SupplierCode>SUP-01<\/SupplierCode><DeliveryStatus>REJECTED<\/DeliveryStatus><DepartmentCode>KT1<\/DepartmentCode><RejectReason>Uszkodzona<\/RejectReason>/);
});

test("pallet envelope sends single pallet number", () => {
    const xml = buildEnvelope("PALLET", device, [{code: "PAL1", scannedAt: ""}], options);
    assert.match(xml, /<\/DeviceInformation><PalletTrackingNumber>PAL1<\/PalletTrackingNumber><\/PalletScanRequest>/);
});

test("pallet unload envelope sends single pallet number", () => {
    const xml = buildEnvelope("PALLET_UNLOAD", device, [{code: "PAL1", scannedAt: ""}], options);
    assert.match(xml, /<PalletUnloadRequest xmlns="http:\/\/warehouse.com\/logistics\/terminal"><DeviceInformation>/);
    assert.match(xml, /<\/DeviceInformation><PalletTrackingNumber>PAL1<\/PalletTrackingNumber><\/PalletUnloadRequest>/);
});

test("parses collect response with partial success", () => {
    const result = parseEnvelope("COLLECT", wrap(
        `<ns2:CollectResponse xmlns:ns2="http://warehouse.com/logistics/terminal"><ns2:ProcessId>P-1</ns2:ProcessId><ns2:Success>false</ns2:Success>`
        + `<ns2:CollectResponseDetails><ns2:CollectResponseDetail><ns2:TrackingNumber>FTM-1</ns2:TrackingNumber><ns2:Success>true</ns2:Success></ns2:CollectResponseDetail></ns2:CollectResponseDetails>`
        + `</ns2:CollectResponse>`));
    assert.equal(result.processId, "P-1");
    assert.equal(result.success, false);
    assert.deepEqual(result.details, [{code: "FTM-1", success: true, message: null}]);
});

test("handover envelope contains recipient, escaped signature and tracking numbers", () => {
    const xml = buildEnvelope("HANDOVER", device, items, {...options, recipientName: " Jan Kowalski ", signature: "<svg/>"});
    assert.match(xml, /<HandoverRequest xmlns="http:\/\/warehouse.com\/logistics\/terminal"><DeviceInformation>/);
    assert.match(xml, /<HandoverDetails><RecipientName>Jan Kowalski<\/RecipientName><Signature>&lt;svg\/&gt;<\/Signature><HandoverDetail><TrackingNumber>FTM-1<\/TrackingNumber><\/HandoverDetail>/);
});

test("handover envelope carries a code only for shipments that have one and flags outbox sends in XSD order", () => {
    const withCodes = [{code: "FTM-1", scannedAt: "", handoverCode: " 123456 "}, {code: "FTM-2", scannedAt: ""}];
    const signed = {...options, recipientName: "Jan Kowalski", signature: "<svg/>"};
    const direct = buildEnvelope("HANDOVER", device, withCodes, signed);
    assert.match(direct, /<HandoverDetail><TrackingNumber>FTM-1<\/TrackingNumber><HandoverCode>123456<\/HandoverCode><\/HandoverDetail><HandoverDetail><TrackingNumber>FTM-2<\/TrackingNumber><\/HandoverDetail>/);
    assert.doesNotMatch(direct, /RegisteredOffline/);
    const queued = buildEnvelope("HANDOVER", device, withCodes, signed, true);
    assert.match(queued, /<Signature>&lt;svg\/&gt;<\/Signature><RegisteredOffline>true<\/RegisteredOffline><HandoverDetail>/);
    assert.doesNotMatch(buildEnvelope("COLLECT", device, withCodes, signed, true), /RegisteredOffline|HandoverCode/);
});

test("handover envelope names a neighbour or a safe place in XSD order and leaves the recipient implicit", () => {
    const neighbour = buildEnvelope("HANDOVER", device, items,
        {...options, recipientName: "Anna Nowak", signature: "<svg/>", handoverPlace: "NEIGHBOUR"}, true);
    assert.match(neighbour, /<RegisteredOffline>true<\/RegisteredOffline><HandoverPlace>NEIGHBOUR<\/HandoverPlace><HandoverDetail>/);
    assert.match(buildEnvelope("HANDOVER", device, items, {...options, handoverPlace: "SAFE_PLACE"}),
        /<HandoverDetails><HandoverPlace>SAFE_PLACE<\/HandoverPlace><HandoverDetail>/);
    assert.doesNotMatch(buildEnvelope("HANDOVER", device, items, {...options, handoverPlace: "RECIPIENT"}), /HandoverPlace/);
});

test("handover envelope carries the courier's note right after the place, escaped and trimmed", () => {
    assert.match(buildEnvelope("HANDOVER", device, items, {...options, handoverPlace: "SAFE_PLACE", handoverNote: "  za furtką <A&B>  "}),
        /<HandoverPlace>SAFE_PLACE<\/HandoverPlace><HandoverNote>za furtką &lt;A&amp;B&gt;<\/HandoverNote><HandoverDetail>/);
    assert.doesNotMatch(buildEnvelope("HANDOVER", device, items, {...options, handoverPlace: "NEIGHBOUR", handoverNote: "   "}), /HandoverNote/);
    assert.doesNotMatch(buildEnvelope("HANDOVER", device, items, {...options, handoverPlace: "RECIPIENT", handoverNote: "nr 5"}), /HandoverNote/);
});

test("handover envelope skips empty recipient confirmation", () => {
    const xml = buildEnvelope("HANDOVER", device, items, options);
    assert.match(xml, /<HandoverDetails><HandoverDetail><TrackingNumber>FTM-1/);
});

test("parses handover response with failed detail", () => {
    const result = parseEnvelope("HANDOVER", wrap(
        `<ns2:HandoverResponse xmlns:ns2="http://warehouse.com/logistics/terminal"><ns2:ProcessId>P-9</ns2:ProcessId><ns2:Success>false</ns2:Success>`
        + `<ns2:HandoverResponseDetails><ns2:HandoverResponseDetail><ns2:TrackingNumber>FTM-1</ns2:TrackingNumber><ns2:Success>true</ns2:Success></ns2:HandoverResponseDetail>`
        + `<ns2:HandoverResponseDetail><ns2:TrackingNumber>FTM-2</ns2:TrackingNumber><ns2:Success>false</ns2:Success><ns2:ErrorMessage>Shipment cannot be handed over</ns2:ErrorMessage></ns2:HandoverResponseDetail></ns2:HandoverResponseDetails>`
        + `</ns2:HandoverResponse>`));
    assert.equal(result.processId, "P-9");
    assert.equal(result.success, false);
    assert.equal(result.details[0].success, true);
    assert.equal(result.details[1].success, false);
    assert.equal(result.details[1].message, "Shipment cannot be handed over");
});

test("parses pallet response", () => {
    const result = parseEnvelope("PALLET", wrap(
        `<PalletScanResponse xmlns="http://warehouse.com/logistics/terminal"><ProcessId>P-2</ProcessId><Success>true</Success><PalletTrackingNumber>PAL1</PalletTrackingNumber>`
        + `<PalletStatus>LOADED</PalletStatus><AlreadyLoaded>true</AlreadyLoaded>`
        + `<PalletScanResponseDetails><PalletScanResponseDetail><TrackingNumber>FTM-9</TrackingNumber><Success>true</Success><ShipmentStatus>DEPOT</ShipmentStatus></PalletScanResponseDetail>`
        + `<PalletScanResponseDetail><TrackingNumber>FTM-10</TrackingNumber><Success>false</Success><ErrorMessage>Lost</ErrorMessage></PalletScanResponseDetail></PalletScanResponseDetails></PalletScanResponse>`));
    assert.equal(result.success, true);
    assert.equal(result.summary, "Paleta PAL1 — LOADED · już załadowana");
    assert.equal(result.palletCode, "PAL1");
    assert.equal(result.details.length, 2);
    assert.equal(result.details[0].code, "FTM-9");
    assert.equal(result.details[1].message, "Lost");
});

test("parses pallet unload response", () => {
    const result = parseEnvelope("PALLET_UNLOAD", wrap(
        `<PalletUnloadResponse xmlns="http://warehouse.com/logistics/terminal"><ProcessId>P-5</ProcessId><Success>true</Success><PalletTrackingNumber>PAL1</PalletTrackingNumber>`
        + `<PalletStatus>DELIVERED</PalletStatus><AlreadyUnloaded>false</AlreadyUnloaded>`
        + `<PalletScanResponseDetails><PalletScanResponseDetail><TrackingNumber>FTM-9</TrackingNumber><Success>true</Success><ShipmentStatus>ACCEPTED</ShipmentStatus></PalletScanResponseDetail></PalletScanResponseDetails></PalletUnloadResponse>`));
    assert.equal(result.processId, "P-5");
    assert.equal(result.success, true);
    assert.equal(result.summary, "Paleta PAL1 — DELIVERED");
    assert.equal(result.palletCode, "PAL1");
    assert.deepEqual(result.details, [{code: "FTM-9", success: true, message: "ACCEPTED"}]);
});

test("reports rejected pallet unload", () => {
    const result = parseEnvelope("PALLET_UNLOAD", wrap(
        `<PalletUnloadResponse xmlns="http://warehouse.com/logistics/terminal"><ProcessId>P-6</ProcessId><Success>false</Success><PalletTrackingNumber>PAL1</PalletTrackingNumber>`
        + `<AlreadyUnloaded>false</AlreadyUnloaded><ErrorCode>PALLET_UNLOAD_DEPARTMENT_MISMATCH</ErrorCode><ErrorMessage>Pallet must be unloaded in its destination department</ErrorMessage></PalletUnloadResponse>`));
    assert.equal(result.success, false);
    assert.equal(result.summary, "Paleta PAL1 — Pallet must be unloaded in its destination department");
    assert.equal(result.details.length, 0);
});

test("parses return response with error detail", () => {
    const result = parseEnvelope("RETURN", wrap(
        `<ReturnResponse xmlns="http://warehouse.com/logistics/terminal"><ProcessId>P-3</ProcessId><Success>false</Success><ErrorMessage>Not found</ErrorMessage><DeliveryReturnResponseDetails>`
        + `<DeliveryReturnResponseDetail><TrackingNumber>FTM-1</TrackingNumber><ErrorMessage>Not found</ErrorMessage></DeliveryReturnResponseDetail>`
        + `</DeliveryReturnResponseDetails></ReturnResponse>`));
    assert.equal(result.processId, "P-3");
    assert.equal(result.success, false);
    assert.equal(result.details[0].code, "FTM-1");
    assert.equal(result.details[0].message, "Not found");
});

test("parses return response with the new return shipment", () => {
    const result = parseEnvelope("RETURN", wrap(
        `<ReturnResponse xmlns="http://warehouse.com/logistics/terminal"><ProcessId>P-4</ProcessId><Success>true</Success><DeliveryReturnResponseDetails>`
        + `<DeliveryReturnResponseDetail><TrackingNumber>FTM-1</TrackingNumber><NewTrackingNumber>FTM-RET-1</NewTrackingNumber><UpdateStatus>OK</UpdateStatus></DeliveryReturnResponseDetail>`
        + `</DeliveryReturnResponseDetails></ReturnResponse>`));
    assert.equal(result.success, true);
    assert.deepEqual(result.details, [{code: "FTM-1", success: true, message: "Przesyłka zwrotna FTM-RET-1", newTrackingNumber: "FTM-RET-1"}]);
});

test("SOAP fault is raised as TerminalFaultError", () => {
    const fault = wrap(`<SOAP-ENV:Fault><faultcode>SOAP-ENV:Server</faultcode><faultstring xml:lang="en">Invalid device pair key</faultstring></SOAP-ENV:Fault>`);
    assert.equal(findFaultMessage(fault), "Invalid device pair key");
    assert.throws(() => parseEnvelope("COLLECT", fault), TerminalFaultError);
    assert.equal(findFaultMessage("{\"message\":\"x\"}"), null);
});

test("delivery processes send tracking numbers", () => {
    assert.equal(modeIsDeliveryProcess("RETURN"), true);
    assert.equal(modeIsDeliveryProcess("REJECT"), true);
    assert.equal(modeIsDeliveryProcess("MISS"), true);
    assert.equal(modeIsDeliveryProcess("COLLECT"), false);
    const missed = buildEnvelope("MISS", device, [{code: "PL0001", scannedAt: ""}], options);
    assert.match(missed, /<MissedRequest xmlns="http:\/\/warehouse.com\/logistics\/terminal"><DeviceInformation>/);
    assert.match(missed, /<DeliveryMissedDetail><TrackingNumber>PL0001<\/TrackingNumber><DeliveryStatus>UNKNOWN<\/DeliveryStatus>/);
    assert.doesNotMatch(missed, /ShipmentID/);
    const returned = buildEnvelope("RETURN", device, [{code: "PL0002", scannedAt: ""}], options);
    assert.match(returned, /<ReturnRequest xmlns="http:\/\/warehouse.com\/logistics\/terminal"><DeviceInformation>/);
    assert.match(returned, /<DeliveryReturnDetail><TrackingNumber>PL0002<\/TrackingNumber>/);
});

test("keeps replacement tracking numbers distinct from echoed originals", () => {
    const response = (replacement: string) => wrap(`<RejectResponse><ProcessId>P-5</ProcessId><Success>true</Success><DeliveryRejectResponseDetails>`
        + `<DeliveryRejectResponseDetail><TrackingNumber>OLD-1</TrackingNumber><NewTrackingNumber>${replacement}</NewTrackingNumber><DeliveryStatus>RETURN</DeliveryStatus><Success>true</Success></DeliveryRejectResponseDetail>`
        + `</DeliveryRejectResponseDetails></RejectResponse>`);
    assert.equal(parseEnvelope("REJECT", response("NEW-1")).details[0].newTrackingNumber, "NEW-1");
    const echoed = parseEnvelope("REJECT", response("OLD-1")).details[0];
    assert.equal(echoed.newTrackingNumber, undefined);
    assert.equal(echoed.message, "RETURN");
});

test("out for delivery envelope contains device and tracking numbers", () => {
    const xml = buildEnvelope("OUT_FOR_DELIVERY", device, items, options);
    assert.match(xml, /<OutForDeliveryRequest xmlns="http:\/\/warehouse.com\/logistics\/terminal"><DeviceInformation>/);
    assert.match(xml, /<OutForDeliveryDetails><OutForDeliveryDetail><TrackingNumber>FTM-1<\/TrackingNumber><\/OutForDeliveryDetail><OutForDeliveryDetail><TrackingNumber>FTM-2/);
});

test("parses out for delivery response with rejected parcel", () => {
    const result = parseEnvelope("OUT_FOR_DELIVERY", wrap(
        `<ns2:OutForDeliveryResponse xmlns:ns2="http://warehouse.com/logistics/terminal"><ns2:ProcessId>P-2</ns2:ProcessId><ns2:Success>false</ns2:Success>`
        + `<ns2:OutForDeliveryResponseDetails>`
        + `<ns2:OutForDeliveryResponseDetail><ns2:TrackingNumber>FTM-1</ns2:TrackingNumber><ns2:Success>true</ns2:Success></ns2:OutForDeliveryResponseDetail>`
        + `<ns2:OutForDeliveryResponseDetail><ns2:TrackingNumber>FTM-2</ns2:TrackingNumber><ns2:Success>false</ns2:Success>`
        + `<ns2:ErrorMessage>Shipment 7 is not assigned to the courier</ns2:ErrorMessage></ns2:OutForDeliveryResponseDetail>`
        + `</ns2:OutForDeliveryResponseDetails></ns2:OutForDeliveryResponse>`));
    assert.equal(result.processId, "P-2");
    assert.equal(result.success, false);
    assert.deepEqual(result.details, [
        {code: "FTM-1", success: true, message: null},
        {code: "FTM-2", success: false, message: "Shipment 7 is not assigned to the courier"},
    ]);
});

test("parses failed reject detail and process result", () => {
    const result = parseEnvelope("REJECT", wrap(
        `<RejectResponse xmlns="http://warehouse.com/logistics/terminal"><ProcessId>P-7</ProcessId><Success>false</Success><ErrorMessage>Shipment not found</ErrorMessage>`
        + `<DeliveryRejectResponseDetails><DeliveryRejectResponseDetail><TrackingNumber>FTM-9</TrackingNumber>`
        + `<Success>false</Success><ErrorMessage>Shipment not found</ErrorMessage></DeliveryRejectResponseDetail></DeliveryRejectResponseDetails></RejectResponse>`));
    assert.equal(result.processId, "P-7");
    assert.equal(result.success, false);
    assert.deepEqual(result.details, [{code: "FTM-9", success: false, message: "Shipment not found"}]);
});

test("parses missed response", () => {
    const result = parseEnvelope("MISS", wrap(
        `<MissedResponse xmlns="http://warehouse.com/logistics/terminal"><ProcessId>P-8</ProcessId><Success>true</Success></MissedResponse>`));
    assert.deepEqual(result, {mode: "MISS", processId: "P-8", success: true, details: [], summary: "Zgłoszenie przyjęte"});
});

test("shows attempt number and limit of missed deliveries", () => {
    const detail = (code: string, attempt: number) => `<DeliveryMissedResponseDetail><TrackingNumber>${code}</TrackingNumber>`
        + `<DeliveryAttemptNumber>${attempt}</DeliveryAttemptNumber><MaxDeliveryAttempts>2</MaxDeliveryAttempts></DeliveryMissedResponseDetail>`;
    const result = parseEnvelope("MISS", wrap(
        `<MissedResponse xmlns="http://warehouse.com/logistics/terminal"><ProcessId>P-8</ProcessId><Success>true</Success>`
        + `<DeliveryMissedResponseDetails>${detail("FTM-1", 1)}${detail("FTM-2", 2)}</DeliveryMissedResponseDetails></MissedResponse>`));
    assert.deepEqual(result.details, [
        {code: "FTM-1", success: true, message: "Próba 1 z 2"},
        {code: "FTM-2", success: true, message: "Próba 2 z 2 — limit wyczerpany, przesyłka do zwrotu"},
    ]);
});

test("accept envelope contains device and tracking numbers", () => {
    const xml = buildEnvelope("ACCEPT", device, items, options);
    assert.match(xml, /<AcceptRequest xmlns="http:\/\/warehouse.com\/logistics\/terminal"><DeviceInformation>/);
    assert.match(xml, /<AcceptDetails><AcceptDetail><TrackingNumber>FTM-1<\/TrackingNumber><\/AcceptDetail><AcceptDetail><TrackingNumber>FTM-2/);
});

test("parses accept response per parcel", () => {
    const result = parseEnvelope("ACCEPT", wrap(
        `<ns2:AcceptResponse xmlns:ns2="http://warehouse.com/logistics/terminal"><ns2:ProcessId>P-3</ns2:ProcessId>`
        + `<ns2:AcceptResponseDetails>`
        + `<ns2:AcceptResponseDetail><ns2:TrackingNumber>FTM-1</ns2:TrackingNumber><ns2:Success>true</ns2:Success></ns2:AcceptResponseDetail>`
        + `</ns2:AcceptResponseDetails></ns2:AcceptResponse>`));
    assert.equal(result.processId, "P-3");
    assert.deepEqual(result.details, [{code: "FTM-1", success: true, message: null}]);
});

test("return envelope carries each item's own token and falls back to the options token", () => {
    const xml = buildEnvelope("RETURN", device, [
        {code: "FTM-RET-1", scannedAt: "", returnToken: "111111"},
        {code: "FTM-RET-2", scannedAt: "", returnToken: "222222"},
        {code: "FTM-3", scannedAt: ""},
    ], options);
    assert.deepEqual([...xml.matchAll(/<ReturnToken>([^<]*)<\/ReturnToken>/g)].map((match) => match[1]), ["111111", "222222", "12345"]);
});

test("a collect rejection keeps its error code", () => {
    const result = parseEnvelope("COLLECT", wrap(
        `<CollectResponse xmlns="http://warehouse.com/logistics/terminal"><ProcessId>P-9</ProcessId><Success>false</Success><CollectResponseDetails>`
        + `<CollectResponseDetail><TrackingNumber>FTM-1</TrackingNumber><Success>false</Success><ErrorCode>SCAN_REQUIRED</ErrorCode>`
        + `<ErrorMessage>Shipment must be scanned at pickup</ErrorMessage></CollectResponseDetail></CollectResponseDetails></CollectResponse>`));
    assert.deepEqual(result.details, [{code: "FTM-1", success: false, message: "Shipment must be scanned at pickup", errorCode: "SCAN_REQUIRED"}]);
});
