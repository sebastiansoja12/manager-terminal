import assert from "node:assert/strict";
import {test} from "node:test";
import {filterProcessParcels, filterProcesses, hasNextPage, humanMessage, mergeProcessPages, pageItems, parcelCount, parseProcessRequest, processListReport, processResultReport, summarizeProcess} from "./processes.ts";
import type {ProcessLog, ProcessParcel, ProcessSummary} from "./processes.ts";

const NS = "http://warehouse.com/logistics/terminal";
const DECLARATION = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

const log = (request: string, response: string | null, status: ProcessLog["status"] = "SUCCESS",
             faultDescription: string | null = null): ProcessLog => ({
    processId: "p-1",
    request,
    response,
    createdAt: "2026-10-24T08:00:00Z",
    modifiedAt: null,
    status,
    faultDescription,
});

const device = `<DeviceInformation><DeviceID>TL-1</DeviceID></DeviceInformation>`;

test("counts parcels with Polish plural forms", () => {
    assert.equal(parcelCount(1), "1 paczka");
    assert.equal(parcelCount(3), "3 paczki");
    assert.equal(parcelCount(5), "5 paczek");
    assert.equal(parcelCount(12), "12 paczek");
    assert.equal(parcelCount(22), "22 paczki");
});

test("summarizes a partially successful collect with namespaced XML", () => {
    const summary = summarizeProcess(log(
        `${DECLARATION}<ns2:CollectRequest xmlns:ns2="${NS}">${device}<ns2:CollectDetails>`
        + `<ns2:CollectDetail><ns2:TrackingNumber>FTM-1</ns2:TrackingNumber></ns2:CollectDetail>`
        + `<ns2:CollectDetail><ns2:TrackingNumber>FTM-2</ns2:TrackingNumber></ns2:CollectDetail>`
        + `</ns2:CollectDetails></ns2:CollectRequest>`,
        `${DECLARATION}<ns2:CollectResponse xmlns:ns2="${NS}"><ns2:ProcessId>p-1</ns2:ProcessId><ns2:Success>false</ns2:Success>`
        + `<ns2:CollectResponseDetails>`
        + `<ns2:CollectResponseDetail><ns2:TrackingNumber>FTM-1</ns2:TrackingNumber><ns2:Success>true</ns2:Success></ns2:CollectResponseDetail>`
        + `<ns2:CollectResponseDetail><ns2:TrackingNumber>FTM-2</ns2:TrackingNumber><ns2:Success>false</ns2:Success>`
        + `<ns2:ErrorMessage>Shipment cannot be collected from status SENT</ns2:ErrorMessage></ns2:CollectResponseDetail>`
        + `</ns2:CollectResponseDetails></ns2:CollectResponse>`,
    ));
    assert.equal(summary.mode, "COLLECT");
    assert.equal(summary.title, "Odbiór od klienta · 2 paczki");
    assert.equal(summary.outcome, "PARTIAL");
    assert.equal(summary.outcomeLabel, "Częściowo udane");
    assert.deepEqual(summary.parcels.map((parcel) => [parcel.trackingNumber, parcel.success]), [["FTM-1", true], ["FTM-2", false]]);
    assert.equal(summary.parcels[1].message, "Nie można odebrać przesyłki w statusie „Wysłana”");
});

test("summarizes a single-parcel handover with recipient", () => {
    const summary = summarizeProcess(log(
        `<HandoverRequest xmlns="${NS}">${device}<HandoverDetails><RecipientName>Jan Kowalski</RecipientName>`
        + `<HandoverDetail><TrackingNumber>FTM-9</TrackingNumber></HandoverDetail></HandoverDetails></HandoverRequest>`,
        `<HandoverResponse xmlns="${NS}"><Success>true</Success><HandoverResponseDetails>`
        + `<HandoverResponseDetail><TrackingNumber>FTM-9</TrackingNumber><Success>true</Success></HandoverResponseDetail>`
        + `</HandoverResponseDetails></HandoverResponse>`,
    ));
    assert.equal(summary.title, "Doręczenie");
    assert.equal(summary.subtitle, "Odebrał(a): Jan Kowalski");
    assert.equal(summary.outcome, "SUCCESS");
    assert.equal(summary.parcels[0].message, "Doręczona odbiorcy");
});

test("shows the new tracking number after a rejection with redirection from a legacy TerminalRequest log", () => {
    const summary = summarizeProcess(log(
        `<TerminalRequest xmlns="${NS}"><ProcessType>REJECT</ProcessType><DeliveryRejectRequest><DeliveryRejectDetails>`
        + `<DeliveryRejectDetail><TrackingNumber>FTM-3</TrackingNumber><RejectReason>Uszkodzona</RejectReason></DeliveryRejectDetail>`
        + `</DeliveryRejectDetails></DeliveryRejectRequest></TerminalRequest>`,
        `<TerminalResponse><ProcessId>p-1</ProcessId><DeliveryRejectResponse><DeliveryRejectResponseDetails>`
        + `<DeliveryRejectResponseDetail><TrackingNumber>FTM-3</TrackingNumber><NewTrackingNumber>FTM-3R</NewTrackingNumber>`
        + `<DeliveryStatus>REJECTED</DeliveryStatus></DeliveryRejectResponseDetail>`
        + `</DeliveryRejectResponseDetails></DeliveryRejectResponse></TerminalResponse>`,
    ));
    assert.equal(summary.title, "Odmowa przyjęcia");
    assert.equal(summary.subtitle, "Powód: Uszkodzona");
    assert.deepEqual(summary.parcels, [{
        trackingNumber: "FTM-3", success: true, newTrackingNumber: "FTM-3R",
        message: "Odmowa przyjęta — przesyłka wraca do nadawcy",
    }]);
});

test("does not report a new number when it equals the original", () => {
    const summary = summarizeProcess(log(
        `<TerminalRequest xmlns="${NS}"><ProcessType>REJECT</ProcessType><DeliveryRejectRequest><DeliveryRejectDetails>`
        + `<DeliveryRejectDetail><TrackingNumber>FTM-4</TrackingNumber></DeliveryRejectDetail></DeliveryRejectDetails></DeliveryRejectRequest></TerminalRequest>`,
        `<TerminalResponse><DeliveryRejectResponse><DeliveryRejectResponseDetails><DeliveryRejectResponseDetail>`
        + `<TrackingNumber>FTM-4</TrackingNumber><NewTrackingNumber>FTM-4</NewTrackingNumber></DeliveryRejectResponseDetail>`
        + `</DeliveryRejectResponseDetails></DeliveryRejectResponse></TerminalResponse>`,
    ));
    assert.equal(summary.parcels[0].newTrackingNumber, null);
    assert.equal(summary.parcels[0].message, "Odmowa przyjęta");
});

test("summarizes returns with a created return shipment and a failed parcel", () => {
    const summary = summarizeProcess(log(
        `<TerminalRequest xmlns="${NS}"><ProcessType>RETURN</ProcessType><DeliveryReturnRequest><DeliveryReturnDetails>`
        + `<DeliveryReturnDetail><TrackingNumber>FTM-5</TrackingNumber></DeliveryReturnDetail>`
        + `<DeliveryReturnDetail><TrackingNumber>FTM-6</TrackingNumber></DeliveryReturnDetail>`
        + `</DeliveryReturnDetails></DeliveryReturnRequest></TerminalRequest>`,
        `<TerminalResponse><DeliveryReturnResponse><DeliveryReturnResponseDetails>`
        + `<DeliveryReturnResponseDetail><TrackingNumber>FTM-5</TrackingNumber><NewTrackingNumber>FTM-5Z</NewTrackingNumber><UpdateStatus>OK</UpdateStatus></DeliveryReturnResponseDetail>`
        + `<DeliveryReturnResponseDetail><TrackingNumber>FTM-6</TrackingNumber><UpdateStatus>NOT_OK</UpdateStatus><ErrorMessage>Wrong return token</ErrorMessage></DeliveryReturnResponseDetail>`
        + `</DeliveryReturnResponseDetails></DeliveryReturnResponse></TerminalResponse>`,
    ));
    assert.equal(summary.title, "Zwrot · 2 paczki");
    assert.equal(summary.outcome, "PARTIAL");
    assert.equal(summary.parcels[0].newTrackingNumber, "FTM-5Z");
    assert.equal(summary.parcels[0].message, "Zwrot zarejestrowany — utworzono przesyłkę zwrotną");
    assert.equal(summary.parcels[1].success, false);
    assert.equal(summary.parcels[1].message, "Nieprawidłowy token zwrotu");
});

test("uses request parcels and process status for missed deliveries", () => {
    const request = `<TerminalRequest xmlns="${NS}"><ProcessType>MISS</ProcessType><DeliveryMissedRequest><DeliveryMissedDetails>`
        + `<DeliveryMissedDetail><TrackingNumber>FTM-7</TrackingNumber></DeliveryMissedDetail>`
        + `</DeliveryMissedDetails></DeliveryMissedRequest></TerminalRequest>`;
    const done = summarizeProcess(log(request, `<TerminalResponse><ProcessId>p-1</ProcessId></TerminalResponse>`));
    assert.equal(done.title, "Nieobecny odbiorca");
    assert.equal(done.outcome, "SUCCESS");
    assert.deepEqual(done.parcels[0], {trackingNumber: "FTM-7", success: true, message: "Zgłoszono nieobecność odbiorcy", newTrackingNumber: null});

    const failed = summarizeProcess(log(request, null, "FAILURE", "Shipment with tracking number FTM-7 not found"));
    assert.equal(failed.outcome, "FAILED");
    assert.equal(failed.problem, "Nie znaleziono przesyłki FTM-7");
    assert.equal(failed.parcels[0].success, false);
});

test("lists shipments loaded by a pallet scan", () => {
    const summary = summarizeProcess(log(
        `<PalletScanRequest xmlns="${NS}">${device}<PalletTrackingNumber>PAL1</PalletTrackingNumber></PalletScanRequest>`,
        `<PalletScanResponse xmlns="${NS}"><Success>true</Success><PalletTrackingNumber>PAL1</PalletTrackingNumber>`
        + `<PalletStatus>LOADED</PalletStatus><AlreadyLoaded>true</AlreadyLoaded><PalletScanResponseDetails>`
        + `<PalletScanResponseDetail><TrackingNumber>FTM-8</TrackingNumber><Success>true</Success><ShipmentStatus>SENT</ShipmentStatus></PalletScanResponseDetail>`
        + `</PalletScanResponseDetails></PalletScanResponse>`,
    ));
    assert.equal(summary.title, "Skan palety PAL1");
    assert.equal(summary.palletCode, "PAL1");
    assert.equal(summary.subtitle, "Paleta: LOADED, była już załadowana");
    assert.deepEqual(summary.parcels, [{trackingNumber: "FTM-8", success: true, message: "Status: Wysłana", newTrackingNumber: null}]);
});

test("lists shipments accepted by a pallet unload", () => {
    const summary = summarizeProcess(log(
        `<PalletUnloadRequest xmlns="${NS}">${device}<PalletTrackingNumber>PAL1</PalletTrackingNumber></PalletUnloadRequest>`,
        `<PalletUnloadResponse xmlns="${NS}"><Success>true</Success><PalletTrackingNumber>PAL1</PalletTrackingNumber>`
        + `<PalletStatus>DELIVERED</PalletStatus><AlreadyUnloaded>true</AlreadyUnloaded><PalletScanResponseDetails>`
        + `<PalletScanResponseDetail><TrackingNumber>FTM-8</TrackingNumber><Success>true</Success><ShipmentStatus>ACCEPTED</ShipmentStatus></PalletScanResponseDetail>`
        + `</PalletScanResponseDetails></PalletUnloadResponse>`,
    ));
    assert.equal(summary.mode, "PALLET_UNLOAD");
    assert.equal(summary.palletCode, "PAL1");
    assert.equal(summary.title, "Rozładunek palety PAL1");
    assert.equal(summary.subtitle, "Paleta: DELIVERED, była już rozładowana");
    assert.equal(summary.parcels[0].trackingNumber, "FTM-8");
    assert.equal(summary.parcels[0].success, true);
});

test("marks processes without a response as pending and unknown requests as other operations", () => {
    const pending = summarizeProcess(log(
        `<CollectRequest xmlns="${NS}"><CollectDetails><CollectDetail><TrackingNumber>FTM-1</TrackingNumber></CollectDetail></CollectDetails></CollectRequest>`,
        null, "CREATED"));
    assert.equal(pending.outcome, "PENDING");
    assert.equal(pending.outcomeLabel, "W toku");
    assert.equal(pending.parcels[0].success, null);

    const other = summarizeProcess(log("<SomethingElse/>", null, "SUCCESS"));
    assert.equal(other.title, "Inna operacja");
    assert.equal(other.mode, null);
    assert.equal(parseProcessRequest("not xml").mode, null);
});

test("translates known backend messages and keeps unknown ones", () => {
    assert.equal(humanMessage("Invalid device pair key"), "Urządzenie nie jest sparowane z systemem");
    assert.equal(humanMessage("Tracking number is duplicated in request"), "Numer zeskanowano więcej niż raz");
    assert.equal(humanMessage("Tracking number is required"), "Brak numeru przesyłki");
    assert.equal(humanMessage("Shipment 7 has reached the delivery attempt limit"), "Wykorzystano wszystkie próby doręczenia. Przesyłka do zwrotu");
    assert.equal(humanMessage("Shipment must be scanned at pickup"), "Przy odbiorze przesyłkę trzeba zeskanować");
    assert.equal(humanMessage("Coś innego"), "Coś innego");
    assert.equal(humanMessage("  "), null);
});

test("reads both Spring page shapes", () => {
    const item = log("<x/>", null);
    assert.deepEqual(pageItems({content: [item], last: false}), [item]);
    assert.equal(hasNextPage({content: [item], last: false}), true);
    assert.equal(hasNextPage({content: [item], page: {number: 0, totalPages: 1}}), false);
    assert.equal(hasNextPage({content: [item], page: {number: 0, totalPages: 3}}), true);
    assert.deepEqual(pageItems(null), []);
});

test("filters process parcel outcomes and searches original, replacement and translated message text", () => {
    const rows: ProcessParcel[] = [
        {trackingNumber: "PKG-1", success: true, newTrackingNumber: "NEW-1", message: "Odebrana"},
        {trackingNumber: "PKG-2", success: false, newTrackingNumber: null, message: "Błędny adres"},
        {trackingNumber: "PKG-3", success: null, newTrackingNumber: null, message: null},
    ];
    assert.deepEqual(filterProcessParcels(rows, "new-1", "ALL"), [rows[0]]);
    assert.deepEqual(filterProcessParcels(rows, "bledny", "FAILED"), [rows[1]]);
    assert.deepEqual(filterProcessParcels(rows, "", "PENDING"), [rows[2]]);
    assert.deepEqual(filterProcessParcels(rows, "PKG-2", "SUCCESS"), []);
    assert.equal(rows.length, 3);
});

test("process result reports include selected outcomes without serializing recipient or authentication data", () => {
    const summary = summarizeProcess(log(
        `<HandoverRequest xmlns="${NS}"><DeviceInformation><PairKey>SECRET_PAIR_KEY</PairKey></DeviceInformation>`
        + `<HandoverDetails><RecipientName>PRIVATE_SIGNER</RecipientName><Signature>SECRET_SIGNATURE</Signature>`
        + `<HandoverDetail><TrackingNumber>PKG-1</TrackingNumber></HandoverDetail></HandoverDetails></HandoverRequest>`, null,
    ));
    const report = processResultReport(summary, summary.parcels);
    assert.match(report, /Proces: p-1/);
    assert.match(report, /PKG-1/);
    assert.doesNotMatch(report, /SECRET_|PRIVATE_SIGNER|PairKey|HandoverRequest/);
    assert.match(processResultReport(summary, []), /Wybrane pozycje: 0\/1/);
});

test("filters loaded processes by outcome, mode, original or replacement code, pallet and translated issue", () => {
    const parcel: ProcessParcel = {trackingNumber: "PKG-1", newTrackingNumber: "NEW-1", success: false, message: "Błędny adres"};
    const first: ProcessSummary = {id: "p-10", mode: "RETURN", outcome: "PARTIAL", title: "Zwrot", subtitle: "PRIVATE_SIGNER", createdAt: null,
        outcomeLabel: "Częściowo udane", problem: null, parcels: [parcel]};
    const second: ProcessSummary = {...first, id: "p-20", mode: "PALLET", title: "Skan palety", palletCode: "PAL-2", outcome: "SUCCESS", outcomeLabel: "Udane", parcels: []};
    const processes = [first, second];
    for (const query of ["pkg-1", "new-1", "bledny adres", "p-10"]) { assert.deepEqual(filterProcesses(processes, query, "ALL", "ALL"), [first]); }
    assert.deepEqual(filterProcesses(processes, "pal-2", "PALLET", "SUCCESS"), [second]);
    assert.deepEqual(filterProcesses(processes, "PKG-1", "ALL", "SUCCESS"), []);
    assert.deepEqual(filterProcesses(processes, "PRIVATE_SIGNER", "ALL", "ALL"), []);
    assert.deepEqual(filterProcesses(processes, " ", "ALL", "ALL"), processes);
});

test("pagination preserves order, updates duplicate summaries and stops repeated or empty nonfinal pages", () => {
    const first = summarizeProcess(log("<x/>", null));
    const second = {...first, id: "p-2"};
    const updated = {...first, problem: "Updated result"};
    const merged = mergeProcessPages([first], [updated, second], true);
    assert.deepEqual(merged, [updated, second]);
    assert.equal(first.problem, null);
    assert.throws(() => mergeProcessPages([first], [updated], true), /nie zwrócił nowych/);
    assert.throws(() => mergeProcessPages([first], [], true), /nie zwrócił nowych/);
    assert.deepEqual(mergeProcessPages([first], [updated], false), [updated]);
    assert.deepEqual(mergeProcessPages([], [], false), []);
});

test("process list reports identify partial search scope without exposing raw requests or signer details", () => {
    const summary = summarizeProcess(log(`<HandoverRequest><HandoverDetails><RecipientName>PRIVATE_SIGNER</RecipientName>`
        + `<PairKey>SECRET_KEY</PairKey><HandoverDetail><TrackingNumber>PKG-1</TrackingNumber></HandoverDetail></HandoverDetails></HandoverRequest>`, null));
    const report = processListReport([summary], {loadedCount: 20, hasMore: true, loadedAt: "2026-11-24T10:00:00Z"});
    assert.match(report, /1\/20 odczytanych/);
    assert.match(report, /starsze strony/);
    assert.match(report, /p-1/);
    assert.doesNotMatch(report, /PRIVATE_|SECRET_|PairKey|RecipientName/);
});

test("summarizes out for delivery with a parcel assigned to another courier", () => {
    const summary = summarizeProcess(log(
        `<OutForDeliveryRequest xmlns="${NS}">${device}<OutForDeliveryDetails>`
        + `<OutForDeliveryDetail><TrackingNumber>FTM-1</TrackingNumber></OutForDeliveryDetail>`
        + `<OutForDeliveryDetail><TrackingNumber>FTM-2</TrackingNumber></OutForDeliveryDetail>`
        + `</OutForDeliveryDetails></OutForDeliveryRequest>`,
        `<OutForDeliveryResponse xmlns="${NS}"><Success>false</Success><OutForDeliveryResponseDetails>`
        + `<OutForDeliveryResponseDetail><TrackingNumber>FTM-1</TrackingNumber><Success>true</Success></OutForDeliveryResponseDetail>`
        + `<OutForDeliveryResponseDetail><TrackingNumber>FTM-2</TrackingNumber><Success>false</Success>`
        + `<ErrorMessage>Shipment 7 is not assigned to the courier</ErrorMessage></OutForDeliveryResponseDetail>`
        + `</OutForDeliveryResponseDetails></OutForDeliveryResponse>`,
    ));
    assert.equal(summary.mode, "OUT_FOR_DELIVERY");
    assert.equal(summary.title, "Wydanie do doręczenia · 2 paczki");
    assert.equal(summary.outcome, "PARTIAL");
    assert.equal(summary.parcels[0].message, "Wydana do doręczenia");
    assert.equal(summary.parcels[1].message, "Przesyłka nie jest przypisana do Ciebie");
});

test("translates department acceptance status errors", () => {
    assert.equal(humanMessage("Shipment cannot be accepted in department from status SENT"),
        "Nie można przyjąć na oddział przesyłki w statusie „Wysłana”");
});

test("translates out for delivery status errors", () => {
    assert.equal(humanMessage("Shipment cannot be sent out for delivery from status SENT"),
        "Nie można wydać do doręczenia przesyłki w statusie „Wysłana”");
    assert.equal(humanMessage("Shipment 7 is not in its destination department"), "Przesyłka nie jest w oddziale doręczającym");
});

test("summarizes a typed RejectRequest log with a redirected and a failed parcel", () => {
    const summary = summarizeProcess(log(
        `<RejectRequest xmlns="${NS}"><DeviceInformation><DeviceID>TL:1</DeviceID></DeviceInformation><DeliveryRejectDetails>`
        + `<DeliveryRejectDetail><TrackingNumber>FTM-10</TrackingNumber><RejectReason>Uszkodzona</RejectReason></DeliveryRejectDetail>`
        + `<DeliveryRejectDetail><TrackingNumber>FTM-11</TrackingNumber><RejectReason>Uszkodzona</RejectReason></DeliveryRejectDetail>`
        + `</DeliveryRejectDetails></RejectRequest>`,
        `<RejectResponse xmlns="${NS}"><ProcessId>p-2</ProcessId><Success>false</Success><ErrorMessage>Missing shipment</ErrorMessage><DeliveryRejectResponseDetails>`
        + `<DeliveryRejectResponseDetail><TrackingNumber>FTM-10</TrackingNumber><NewTrackingNumber>FTM-10R</NewTrackingNumber><Success>true</Success></DeliveryRejectResponseDetail>`
        + `<DeliveryRejectResponseDetail><TrackingNumber>FTM-11</TrackingNumber><Success>false</Success><ErrorMessage>Missing shipment</ErrorMessage></DeliveryRejectResponseDetail>`
        + `</DeliveryRejectResponseDetails></RejectResponse>`,
    ));
    assert.equal(summary.subtitle, "Powód: Uszkodzona");
    assert.deepEqual(summary.parcels.map((parcel) => [parcel.trackingNumber, parcel.success, parcel.newTrackingNumber]),
        [["FTM-10", true, "FTM-10R"], ["FTM-11", false, null]]);
    assert.notEqual(summary.outcome, "SUCCESS");
});

test("summarizes a typed ReturnRequest log", () => {
    const summary = summarizeProcess(log(
        `<ReturnRequest xmlns="${NS}"><DeviceInformation><DeviceID>TL:1</DeviceID></DeviceInformation><DeliveryReturnDetails>`
        + `<DeliveryReturnDetail><TrackingNumber>FTM-12</TrackingNumber></DeliveryReturnDetail></DeliveryReturnDetails></ReturnRequest>`,
        `<ReturnResponse xmlns="${NS}"><ProcessId>p-3</ProcessId><Success>true</Success><DeliveryReturnResponseDetails>`
        + `<DeliveryReturnResponseDetail><TrackingNumber>FTM-12</TrackingNumber><NewTrackingNumber>FTM-12Z</NewTrackingNumber><UpdateStatus>OK</UpdateStatus></DeliveryReturnResponseDetail>`
        + `</DeliveryReturnResponseDetails></ReturnResponse>`,
    ));
    assert.equal(summary.outcome, "SUCCESS");
    assert.equal(summary.parcels[0].newTrackingNumber, "FTM-12Z");
});

test("summarizes a typed MissedRequest log", () => {
    const summary = summarizeProcess(log(
        `<MissedRequest xmlns="${NS}"><DeviceInformation><DeviceID>TL:1</DeviceID></DeviceInformation><DeliveryMissedDetails>`
        + `<DeliveryMissedDetail><TrackingNumber>FTM-13</TrackingNumber></DeliveryMissedDetail></DeliveryMissedDetails></MissedRequest>`,
        `<MissedResponse xmlns="${NS}"><ProcessId>p-4</ProcessId><Success>true</Success></MissedResponse>`,
    ));
    assert.equal(summary.title, "Nieobecny odbiorca");
    assert.equal(summary.outcome, "SUCCESS");
    assert.equal(summary.parcels[0].trackingNumber, "FTM-13");
});

test("a collect rejected with the whole request is described in Polish", () => {
    assert.equal(humanMessage("Shipment was not collected because another shipment in the request was rejected"),
        "Nie odebrano, bo inna przesyłka w zgłoszeniu została odrzucona");
});

test("other handover refusals are described in Polish", () => {
    assert.equal(humanMessage("Shipment not found"), "Nie znaleziono przesyłki");
    assert.equal(humanMessage("Recipient signature is required"), "Wymagany jest podpis odbiorcy");
    assert.equal(humanMessage("Recipient name is required when the recipient signs"), "Podaj imię i nazwisko osoby podpisującej");
    assert.equal(humanMessage("Recipient signature is required because the handover code could not be verified"), "Nie udało się sprawdzić kodu doręczenia, więc wymagany jest podpis odbiorcy");
    assert.equal(humanMessage("Recipient signature or handover code is required"), "Wymagany jest podpis odbiorcy lub kod doręczenia");
    assert.equal(humanMessage("Operator does not allow handing shipments over to a neighbour"), "Operator nie pozwala wydawać przesyłek sąsiadowi");
    assert.equal(humanMessage("Operator does not allow leaving shipments in a safe place"), "Operator nie pozwala zostawiać przesyłek w bezpiecznym miejscu");
    assert.equal(humanMessage("Neighbour signature is required"), "Wymagany jest podpis sąsiada");
    assert.equal(humanMessage("Describe the safe place where the shipment was left"), "Opisz, gdzie zostawiono przesyłkę");
    assert.equal(humanMessage("Handover code is required"), "Wymagany jest kod doręczenia");
    assert.equal(humanMessage("Handover code is invalid"), "Nieprawidłowy kod doręczenia");
    assert.equal(humanMessage("Handover code has expired"), "Kod doręczenia wygasł");
    assert.equal(humanMessage("Handover code is locked after too many attempts"), "Kod doręczenia zablokowano po zbyt wielu próbach");
    assert.equal(humanMessage("Handover code could not be checked, try again"), "Nie udało się sprawdzić kodu doręczenia, spróbuj ponownie");
});

test("handover scan refusals are described in Polish", () => {
    assert.equal(humanMessage("Shipment must be scanned at delivery"), "Przy doręczeniu przesyłkę trzeba zeskanować");
    assert.equal(humanMessage("Shipment was not handed over because another shipment in the request was rejected"),
        "Nie wydano, bo inna przesyłka w zgłoszeniu została odrzucona");
});
