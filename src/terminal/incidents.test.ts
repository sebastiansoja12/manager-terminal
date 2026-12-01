import assert from "node:assert/strict";
import {test} from "node:test";
import {
    decideAssignedIncident, incidentResolutionBody, incidentReopenBody, TERMINAL_INCIDENT_RESOLUTIONS, appendIncidentTemplate, commentAssignedIncident, filterIncidentHistory, incidentCategoryFromParam, incidentCommentBody, incidentHistoryReport, incidentIdFromParam, incidentLastActivity, incidentPhotoFilename, incidentPhotoSize, incidentReportBody, incidentResolutionSummary, incidentTimeline, incidentTrackingNumber, loadAssignedIncident, loadMyIncidents, loadShipmentIncidents, MAX_INCIDENT_PHOTO_BYTES, myIncidentsReport,
    emptyIncidentCommentDraft, incidentCommentDraftIsEmpty, incidentCommentDraftKey, incidentCommentDraftPrefix, listIncidentCommentDrafts, readIncidentCommentDraft, restoreIncidentCommentDraft,
    sendIncidentCommentDraft, submitIncidentReport, summarizeMyIncidents, validateIncidentPhoto,
} from "./incidents.ts";
import type {Incident, IncidentCommentDraft, IncidentDraftAction, TerminalIncidentResolution, IncidentHistoryFilter, IncidentPhoto, IncidentReport} from "./incidents.ts";

const report: IncidentReport = {shipmentId: {value: "9223372036854775807"}, category: "DAMAGED", severity: "MEDIUM", description: "  Uszkodzony karton  "};
const photo: IncidentPhoto = {uri: "file:///cache/photo.jpg", base64: "/9j/AA==", capturedAt: "2026-11-24T10:00:00.000Z"};

test("comment drafts preserve exact text and review state, rejecting unreadable data without inventing an empty draft", () => {
    const draft = {text: "  Własny tekst\nDrugi wiersz  ", reviewRequired: true, updatedAt: photo.capturedAt};
    assert.deepEqual(readIncidentCommentDraft(JSON.parse(JSON.stringify(draft))), draft);
    assert.deepEqual(readIncidentCommentDraft(null), emptyIncidentCommentDraft());
    assert.equal(incidentCommentDraftIsEmpty({...draft, text: ""}), false);
    assert.equal(incidentCommentDraftIsEmpty({...draft, text: " ", reviewRequired: false}), true);
    for (const invalid of [undefined, {}, {...draft, text: "a".repeat(2001)}, {...draft, reviewRequired: "true"}, {...draft, updatedAt: "bad"}]) {
        assert.throws(() => readIncidentCommentDraft(invalid), /nie zostały nadpisane/);
    }
});

test("comment draft discovery respects exact operator and server boundaries and counts damaged own records", () => {
    const draft = {text: "Own text", reviewRequired: false, updatedAt: photo.capturedAt};
    const own = incidentCommentDraftKey("server", 7, "9223372036854775807");
    const entries = [{key: own, value: draft}, {key: incidentCommentDraftKey("server", 70, "2"), value: draft},
        {key: incidentCommentDraftKey("other", 7, "3"), value: draft}, {key: incidentCommentDraftKey("server", 7, "4"), value: undefined},
        {key: incidentCommentDraftKey("server", 7, "../5"), value: draft}, {key: incidentCommentDraftKey("server", 7, "6"), value: emptyIncidentCommentDraft()}];
    assert.equal(own.startsWith(incidentCommentDraftPrefix("server", "7")), true);
    const result = listIncidentCommentDrafts(entries, "server", "7");
    assert.deepEqual(result.drafts, [{incidentId: "9223372036854775807", draft}]);
    assert.equal(result.invalidCount, 2);
});

test("restoring unwritten text preserves a review marker saved by another view and never bypasses an unreadable record", () => {
    const unsaved = {text: "Unwritten edit", reviewRequired: false, updatedAt: photo.capturedAt};
    const persisted = {...unsaved, text: "Earlier send", reviewRequired: true};
    assert.deepEqual(restoreIncidentCommentDraft(persisted, unsaved), {...unsaved, reviewRequired: true});
    assert.throws(() => restoreIncidentCommentDraft({broken: true}, unsaved), /nie zostały nadpisane/);
    assert.deepEqual(restoreIncidentCommentDraft(null, unsaved), unsaved);
});

test("comment submission waits for the review marker before the POST and clears the draft only after acknowledgment", async () => {
    const draft = {text: "Checked", reviewRequired: false, updatedAt: photo.capturedAt};
    const events: string[] = [];
    let release: () => void = () => {};
    const checkpoint = new Promise<void>((resolve) => { release = resolve; });
    const running = sendIncidentCommentDraft(draft, {
        persist: async (saved) => { events.push(saved.reviewRequired ? "marker" : "clear"); if (saved.reviewRequired) { await checkpoint; } },
        send: async (text) => { assert.equal(text, "Checked"); events.push("post"); },
    });
    assert.deepEqual(events, ["marker"]);
    draft.text = "Changed while storage is pending";
    release(); assert.deepEqual(await running, {cleared: true});
    assert.deepEqual(events, ["marker", "post", "clear"]);
    assert.equal(draft.reviewRequired, false);
});

test("failed checkpoint writes prevent sending, and an uncertain POST leaves a restorable marker that blocks replay", async () => {
    const draft = {text: "Checked", reviewRequired: false, updatedAt: photo.capturedAt};
    await assert.rejects(sendIncidentCommentDraft(draft, {persist: async () => { throw new Error("Storage full"); }, send: async () => assert.fail("No POST before durable checkpoint")}), /Storage full/);
    let stored: IncidentCommentDraft = draft;
    let posts = 0;
    await assert.rejects(sendIncidentCommentDraft(draft, {persist: async (saved) => { stored = JSON.parse(JSON.stringify(saved)); }, send: async () => { posts++; throw new Error("Timeout"); }}), /Timeout/);
    assert.equal(stored.reviewRequired, true);
    await assert.rejects(sendIncidentCommentDraft(readIncidentCommentDraft(stored), {persist: async () => assert.fail("Review must happen first"), send: async () => { posts++; }}), /sprawdź historię/);
    assert.equal(posts, 1);
});

test("a failed local cleanup preserves acknowledgment and the marker instead of treating it as another failed POST", async () => {
    const draft = {text: "Checked", reviewRequired: false, updatedAt: photo.capturedAt};
    let stored: IncidentCommentDraft = draft;
    let posts = 0;
    const result = await sendIncidentCommentDraft(draft, {
        persist: async (saved) => { if (!saved.reviewRequired) { throw new Error("Delete failed"); } stored = JSON.parse(JSON.stringify(saved)); },
        send: async () => { posts++; },
    });
    assert.deepEqual(result, {cleared: false}); assert.equal(posts, 1);
    assert.equal(readIncidentCommentDraft(stored).reviewRequired, true);
});

test("accepts only known categories from quick report links", () => {
    assert.equal(incidentCategoryFromParam("MISSING"), "MISSING");
    assert.equal(incidentCategoryFromParam("LABEL_ISSUE"), "LABEL_ISSUE");
    for (const invalid of [null, undefined, "__proto__", "constructor", "BAD", ["MISSING"]]) {
        assert.equal(incidentCategoryFromParam(invalid), "DAMAGED");
    }
});

test("description templates append without replacing manually entered text or repeating an existing line", () => {
    const text = "Operator sprawdził miejsce składowania";
    const template = "Brak paczki na palecie";
    assert.equal(appendIncidentTemplate(text, template), `${text}\n${template}`);
    assert.equal(appendIncidentTemplate(`${text}\n${template}`, template), `${text}\n${template}`);
    assert.equal(appendIncidentTemplate(" ", template), template);
    assert.equal(appendIncidentTemplate(text, " "), text);
    assert.throws(() => appendIncidentTemplate("x".repeat(1995), template), /2000/);
});

test("sends shipment identifiers without rounding and escapes the report description", () => {
    const body = incidentReportBody({...report, description: '  Karton "otwarty"\nBok uszkodzony  '});
    assert.match(body, /"value":9223372036854775807/);
    assert.match(body, /Karton \\"otwarty\\"\\nBok uszkodzony/);
    assert.equal(incidentReportBody({...report, description: " "}).endsWith('"description":null}'), true);
});

test("rejects malformed, oversized and already rounded identifiers", () => {
    for (const id of ["0", "-1", "1e4", "1.5", "9223372036854775808", "1},\"other\":true", Number.MAX_SAFE_INTEGER + 1]) {
        assert.throws(() => incidentReportBody({...report, shipmentId: {value: id}}), /identyfikator/);
    }
});

test("validates the required explanation for other problems and the backend text limit", () => {
    assert.throws(() => incidentReportBody({...report, category: "OTHER", description: " "}), /Opisz/);
    assert.throws(() => incidentReportBody({...report, description: "x".repeat(2001)}), /2000/);
    assert.doesNotThrow(() => incidentReportBody({...report, description: "x".repeat(2000)}));
    assert.throws(() => incidentReportBody({...report, category: "__proto__" as IncidentReport["category"]}), /rodzaj/);
});

test("measures JPEG bytes correctly with and without base64 padding", () => {
    assert.equal(incidentPhotoSize("/9j/"), 3);
    assert.equal(incidentPhotoSize("/9j/AA=="), 4);
    assert.equal(incidentPhotoSize("/9j/AAA="), 5);
    assert.equal(incidentPhotoSize("/9j/AAAA"), 6);
    assert.doesNotThrow(() => validateIncidentPhoto(photo));
    assert.doesNotThrow(() => validateIncidentPhoto({...photo, uri: `data:image/jpeg;base64,${photo.base64}`}));
});

test("rejects invalid photo formats, remote URLs and photos exceeding the server limit", () => {
    for (const invalid of [
        {...photo, base64: ""}, {...photo, base64: "iVBORw0KGgo="}, {...photo, base64: "/9j/!A=="},
        {...photo, base64: "/9j/A"}, {...photo, uri: "https://example.com/image.jpg"}, {...photo, capturedAt: "invalid"},
    ]) {
        assert.throws(() => validateIncidentPhoto(invalid), /JPEG/);
    }
    const large = "/9j/" + "AAAA".repeat(Math.ceil(MAX_INCIDENT_PHOTO_BYTES / 3));
    assert.throws(() => validateIncidentPhoto({...photo, base64: large}), /5 MB/);
});

test("uses a stable photo filename containing the incident number", () => {
    const filename = incidentPhotoFilename("9223372036854775807", photo);
    assert.match(filename, /^incydent-9223372036854775807-\d+\.jpg$/);
    assert.equal(incidentPhotoFilename("9223372036854775807", photo), filename);
    assert.throws(() => incidentPhotoFilename("../1", photo), /identyfikator/);
});

const record = (id: number, status: Incident["status"] = "RESOLVED"): Incident => ({
    incidentId: {value: String(id)}, shipmentId: report.shipmentId, trackingNumber: "PKG1", category: "DAMAGED",
    severity: "MEDIUM", status, description: "Uszkodzony karton", reportedAt: photo.capturedAt,
    reporter: {userId: {value: "1"}, username: "kurier"}, assignee: null, entries: [],
});

test("filters incident history by state, category, critical priority and comment text without changing the source", () => {
    const oldest = {...record(1, "OPEN"), description: "Brak paczki", category: "MISSING" as const, reportedAt: "2026-11-20T10:00:00Z"};
    const newest = {...record(2, "IN_PROGRESS"), severity: "CRITICAL" as const, entries: [{type: "COMMENTED", text: "Sprawdzono w Łodzi", occurredAt: photo.capturedAt, actor: record(2).reporter}]};
    const closed = {...record(3), reportedAt: "2026-11-23T10:00:00Z"};
    const source = [oldest, newest, closed];
    const filter: IncidentHistoryFilter = {query: "", status: "ALL", category: "ALL", criticalOnly: false};
    assert.deepEqual(filterIncidentHistory(source, filter).map((incident) => incident.incidentId.value), ["2", "3", "1"]);
    assert.deepEqual(filterIncidentHistory(source, {...filter, status: "ACTIVE"}), [newest, oldest]);
    assert.deepEqual(filterIncidentHistory(source, {...filter, query: "sprawdzono lodzi", criticalOnly: true}), [newest]);
    assert.deepEqual(filterIncidentHistory(source, {...filter, category: "MISSING", status: "OPEN"}), [oldest]);
    assert.deepEqual(filterIncidentHistory(source, {...filter, category: "MISSING", status: "RESOLVED"}), []);
    assert.deepEqual(source.map((incident) => incident.incidentId.value), ["1", "2", "3"]);
});

test("incident reports contain selected saved history without serializing private actor metadata", () => {
    const incident = {...record(1, "OPEN"), reporter: {...record(1).reporter, username: "PRIVATE_REPORTER"}};
    const report = incidentHistoryReport([incident], {trackingNumber: "PKG-1", totalIncidents: 7, loadedAt: photo.capturedAt});
    assert.match(report, /Wybrane zgłoszenia: 1\/7/);
    assert.match(report, /Uszkodzony karton/);
    assert.match(report, /niewysłanego formularza ani zdjęć/);
    assert.doesNotMatch(report, /PRIVATE_REPORTER|userId|reporter/);
});

test("assigned incident lists read every page and reject an unassigned or another operator's record", async () => {
    const owner = {userId: {value: "6047483447382963523"}, username: "operator"};
    const pages: number[] = [];
    const client = {myIncidents: async (page: number) => {
        pages.push(page);
        return {incidents: [{...record(page + 1), assignee: owner}], page, size: 1, totalElements: 2};
    }};
    const records = await loadMyIncidents(client, owner.userId.value);
    assert.deepEqual(pages, [0, 1]); assert.equal(records.length, 2);
    await assert.rejects(loadMyIncidents(client, "another-user"), /przypisania/);
    await assert.rejects(loadMyIncidents({myIncidents: async () => ({incidents: [record(1)], page: 0, size: 20, totalElements: 1})}, owner.userId.value), /przypisania/);
});

test("priority ordering puts active critical cases ahead of newer ordinary or resolved cases and searches parcel codes", () => {
    const ordinary = {...record(1, "OPEN"), trackingNumber: "PKG-1"};
    const critical = {...record(2, "IN_PROGRESS"), severity: "CRITICAL" as const, trackingNumber: "PKG-2", reportedAt: "2026-11-20T10:00:00Z"};
    const closed = {...record(3), severity: "CRITICAL" as const};
    const filter: IncidentHistoryFilter = {query: "", status: "ALL", category: "ALL", criticalOnly: false, order: "PRIORITY"};
    assert.deepEqual(filterIncidentHistory([ordinary, closed, critical], filter), [critical, ordinary, closed]);
    assert.deepEqual(filterIncidentHistory([ordinary, closed, critical], {...filter, query: "pkg-2"}), [critical]);
    const report = myIncidentsReport([critical], {totalIncidents: 3, loadedAt: photo.capturedAt});
    assert.match(report, /Wybrane zgłoszenia: 1\/3/); assert.match(report, /PKG-2/);
    assert.doesNotMatch(report, /PKG-1|username|userId/);
});

test("opens assigned incident parcels using their known code or a single exact shipment ID lookup", async () => {
    const known = await incidentTrackingNumber({shipmentById: async () => assert.fail("Known code needs no metadata lookup")}, {...record(1), trackingNumber: " pkg-1 "});
    assert.equal(known, "PKG-1");
    const missingCode = {...record(1), trackingNumber: null};
    assert.equal(await incidentTrackingNumber({shipmentById: async (id) => {
        assert.equal(id, "9223372036854775807");
        return {shipment: {trackingNumber: {value: " pkg-2 "}}};
    }}, missingCode), "PKG-2");
    await assert.rejects(incidentTrackingNumber({shipmentById: async () => ({shipment: {trackingNumber: {value: ""}}})}, missingCode), /numeru paczki/);
    await assert.rejects(incidentTrackingNumber({shipmentById: async () => assert.fail("Do not query a rounded ID")}, {...missingCode, shipmentId: {value: Number.MAX_SAFE_INTEGER + 1}}), /identyfikatora/);
});

test("incident links accept exact positive identifiers and comment bodies preserve escaped user text within the backend limit", () => {
    assert.equal(incidentIdFromParam(" 9223372036854775807 "), "9223372036854775807");
    for (const value of [null, 4, ["1"], "0", "-1", "1/2", "1e9", "9223372036854775808"]) { assert.equal(incidentIdFromParam(value), null); }
    assert.equal(incidentCommentBody('  Karton "otwarty"\nSprawdzono  '), JSON.stringify({text: 'Karton "otwarty"\nSprawdzono'}));
    assert.throws(() => incidentCommentBody(" "), /1 do 2000/);
    assert.throws(() => incidentCommentBody("a".repeat(2001)), /2000/);
});

test("assigned incident reads and comments require the requested record and fresh owner and status before posting", async () => {
    const assigned = {...record(1, "IN_PROGRESS"), assignee: {userId: {value: "7"}, username: "operator"}};
    const events: string[] = [];
    const client = {incident: async (id: string) => { events.push(`read:${id}`); return assigned; },
        commentIncident: async (id: string, text: string) => { events.push(`comment:${id}:${text}`); }};
    await commentAssignedIncident(client, "1", "7", "  Sprawdzono paczkę  ");
    assert.deepEqual(events, ["read:1", "comment:1:Sprawdzono paczkę"]);
    await assert.rejects(loadAssignedIncident(client, "2", "7"), /inne zgłoszenie/);
    await assert.rejects(loadAssignedIncident(client, "1", "70"), /nie jest już przypisane/);
    events.length = 0;
    await assert.rejects(commentAssignedIncident({...client, incident: async () => ({...assigned, status: "RESOLVED"})}, "1", "7", "Comment"), /rozwiązane/);
    assert.deepEqual(events, []);
    await assert.rejects(commentAssignedIncident(client, "1", "7", " "), /2000/);
    assert.deepEqual(events, []);
    await assert.rejects(commentAssignedIncident(client, "1", "7", "Comment", () => { throw new Error("View no longer active"); }), /View no longer active/);
    assert.deepEqual(events, ["read:1"]);
});

test("comment transport failures propagate once and incident timelines preserve their original ordering", async () => {
    const assigned = {...record(1, "OPEN"), assignee: record(1).reporter};
    let posts = 0;
    await assert.rejects(commentAssignedIncident({incident: async () => assigned, commentIncident: async () => { posts++; throw new Error("Timeout"); }}, "1", "1", "Comment"), /Timeout/);
    assert.equal(posts, 1);
    const source = {...assigned, entries: [
        {type: "REPORTED", actor: assigned.reporter, text: "Old", occurredAt: "2026-11-24T10:00:00Z"},
        {type: "COMMENTED", actor: assigned.reporter, text: "New", occurredAt: "2026-11-24T11:00:00Z"},
    ]};
    assert.deepEqual(incidentTimeline(source).map((entry) => entry.text), ["New", "Old"]);
    assert.equal(source.entries[0].text, "Old");
});

test("assigned work summaries count only active critical cases and keep resolved history separate", () => {
    assert.deepEqual(summarizeMyIncidents([record(1, "OPEN"), {...record(2, "IN_PROGRESS"), severity: "CRITICAL"}, {...record(3), severity: "CRITICAL"}]),
        {total: 3, active: 2, critical: 1});
    assert.deepEqual(summarizeMyIncidents([]), {total: 0, active: 0, critical: 0});
});

test("resolved incident details and reports show the recorded resolution without reviving stale data after reopening", () => {
    const resolved = {...record(1), resolution: "FOUND", resolvedAt: photo.capturedAt};
    assert.deepEqual(incidentResolutionSummary(resolved), {label: "Odnaleziono paczkę", resolvedAt: photo.capturedAt});
    const reopened = {...resolved, status: "IN_PROGRESS" as const};
    assert.equal(incidentResolutionSummary(reopened), null);
    assert.equal(incidentResolutionSummary({...resolved, resolution: "__proto__", resolvedAt: "bad"})?.label, "__proto__");
    assert.equal(incidentResolutionSummary({...resolved, resolvedAt: "bad"})?.resolvedAt, null);
    assert.match(incidentHistoryReport([resolved], {trackingNumber: "PKG1", totalIncidents: 1, loadedAt: photo.capturedAt}), /Rozwiązanie: Odnaleziono paczkę/);
    assert.doesNotMatch(myIncidentsReport([reopened], {totalIncidents: 1, loadedAt: photo.capturedAt}), /rozwiązanie:|Odnaleziono/);
    assert.equal(filterIncidentHistory([resolved, reopened], {query: "odnaleziono", status: "ALL", category: "ALL", criticalOnly: false}).length, 1);
});

test("activity ordering uses the newest actual timestamp and leaves unverified dates last", () => {
    const source = {...record(1, "OPEN"), reportedAt: "2026-11-20T10:00:00Z", updatedAt: "2026-11-21T10:00:00Z",
        resolvedAt: "2027-01-01T10:00:00Z", entries: [{type: "COMMENTED", actor: record(1).reporter, text: "Checked", occurredAt: "2026-11-24T13:00:00+01:00"}]};
    assert.equal(incidentLastActivity(source), "2026-11-24T13:00:00+01:00");
    const unknown = {...record(2), reportedAt: "bad", updatedAt: "bad"};
    const older = {...record(3), reportedAt: "2026-11-24T11:00:00Z"};
    assert.equal(incidentLastActivity(unknown), null);
    assert.deepEqual(filterIncidentHistory([unknown, older, source], {query: "", status: "ALL", category: "ALL", criticalOnly: false, order: "RECENT_ACTIVITY"}), [source, older, unknown]);
    assert.equal(source.entries[0].text, "Checked");
});

test("incident pagination reports unique progress and rejects repeated pages, empty gaps and another shipment", async () => {
    const progress: number[] = [];
    const client = {shipmentIncidents: async (_id: string, page: number) => ({incidents: page ? [record(2)] : [record(1)], page, size: 1, totalElements: 2})};
    const id = String(report.shipmentId.value);
    assert.equal((await loadShipmentIncidents(client, id, (loaded) => progress.push(loaded))).length, 2);
    assert.deepEqual(progress, [1, 2]);
    await assert.rejects(loadShipmentIncidents({shipmentIncidents: async (_id, page) => ({incidents: [record(1)], page, size: 1, totalElements: 2})}, id), /niepełna|powtarza/);
    await assert.rejects(loadShipmentIncidents({shipmentIncidents: async () => ({incidents: [], page: 0, size: 20, totalElements: 2})}, id), /niepełna/);
    await assert.rejects(loadShipmentIncidents(client, "another-shipment"), /przypisania/);
    await assert.rejects(loadShipmentIncidents({shipmentIncidents: async () => ({incidents: [], page: 1, size: 20, totalElements: 0})}, id), /stronę/);
});

test("incident pagination deduplicates overlapping pages and never returns an interrupted or inconsistent history", async () => {
    const id = String(report.shipmentId.value);
    let calls = 0;
    const client = {shipmentIncidents: async (_id: string, page: number) => {
        calls++;
        return {incidents: page ? [{...record(2), status: "OPEN" as const}, record(3)] : [record(1), record(2)], page, size: 2, totalElements: 3};
    }};
    const records = await loadShipmentIncidents(client, id);
    assert.deepEqual(records.map((incident) => incident.incidentId.value), ["1", "2", "3"]);
    assert.equal(records[1].status, "OPEN");
    calls = 0;
    await assert.rejects(loadShipmentIncidents(client, id, () => { throw new Error("Cancelled read"); }), /Cancelled read/);
    assert.equal(calls, 1);
    await assert.rejects(loadShipmentIncidents({shipmentIncidents: async () => ({incidents: [record(1)], page: 0, size: 20, totalElements: 0})}, id), /zmieniła się/);
});

test("loads every page so an older reopened incident is available for updates", async () => {
    const pages: number[] = [];
    const client = {shipmentIncidents: async (shipmentId: string, page: number) => {
        assert.equal(shipmentId, "9223372036854775807");
        pages.push(page);
        return {incidents: page === 0 ? Array.from({length: 20}, (_, index) => record(index)) : [record(20, "OPEN")],
            page, size: 20, totalElements: 21};
    }};
    const incidents = await loadShipmentIncidents(client, String(report.shipmentId.value));
    assert.deepEqual(pages, [0, 1]);
    assert.equal(incidents.length, 21);
    assert.equal(incidents.find((incident) => incident.status === "OPEN")?.incidentId.value, "20");
});

test("stops on empty pages and propagates history errors instead of treating them as an empty history", async () => {
    const client = {shipmentIncidents: async () => ({incidents: [], page: 0, size: 20, totalElements: 0})};
    assert.deepEqual(await loadShipmentIncidents(client, "1"), []);
    await assert.rejects(loadShipmentIncidents({shipmentIncidents: async () => { throw new Error("Offline"); }}, "1"), /Offline/);
});

const submissionClient = () => ({
    shipmentIncidents: async () => ({incidents: [], page: 0, size: 20, totalElements: 0}),
    reportIncident: async (_report: IncidentReport) => ({value: "9223372036854775806"}),
    uploadIncidentPhoto: async (_shipmentId: string, _incidentId: string, _photo: IncidentPhoto) => {},
});

test("records the created incident before attempting the photo upload", async () => {
    const events: string[] = [];
    const client = submissionClient();
    client.reportIncident = async () => { events.push("report"); return {value: "9"}; };
    client.uploadIncidentPhoto = async (shipmentId, incidentId, captured) => {
        assert.equal(shipmentId, "9223372036854775807");
        assert.equal(incidentId, "9");
        assert.equal(captured, photo);
        events.push("photo");
    };
    assert.equal(await submitIncidentReport(client, report, photo, null, (id) => events.push(`record:${id}`)), "9");
    assert.deepEqual(events, ["report", "record:9", "photo"]);
});

test("retrying a failed photo upload does not create another incident", async () => {
    const client = submissionClient();
    let reports = 0;
    let uploads = 0;
    let reportedId: string | null = null;
    client.reportIncident = async () => { reports++; return {value: "9"}; };
    client.uploadIncidentPhoto = async () => { if (++uploads === 1) { throw new Error("Photo timeout"); } };
    const remember = (id: string) => { reportedId = id; };
    await assert.rejects(submitIncidentReport(client, report, photo, reportedId, remember), /Photo timeout/);
    assert.equal(reportedId, "9");
    await submitIncidentReport(client, report, photo, reportedId, remember);
    assert.equal(reports, 1);
    assert.equal(uploads, 2);
});

test("does not upload a photo after a rejected report or create a report with an invalid photo", async () => {
    const client = submissionClient();
    let uploads = 0;
    let reports = 0;
    client.reportIncident = async () => { reports++; throw new Error("Conflict"); };
    client.uploadIncidentPhoto = async () => { uploads++; };
    await assert.rejects(submitIncidentReport(client, report, photo, null, () => assert.fail("No incident created")), /Conflict/);
    await assert.rejects(submitIncidentReport(client, report, {...photo, base64: ""}, null, () => {}), /JPEG/);
    assert.equal(uploads, 0);
    assert.equal(reports, 1);
});

test("can report without a photo or finish an already recorded report without uploading again", async () => {
    const client = submissionClient();
    client.uploadIncidentPhoto = async () => assert.fail("No photo to upload");
    const remembered: string[] = [];
    assert.equal(await submitIncidentReport(client, report, null, null, (id) => remembered.push(id)), "9223372036854775806");
    client.reportIncident = async () => assert.fail("Report already exists");
    assert.equal(await submitIncidentReport(client, report, null, "9", (id) => remembered.push(id)), "9");
    assert.deepEqual(remembered, ["9223372036854775806", "9"]);
});


test("terminal decisions accept only supported resolutions and respect required notes and raw limits", () => {
    for (const resolution of TERMINAL_INCIDENT_RESOLUTIONS) {
        assert.deepEqual(JSON.parse(incidentResolutionBody(resolution, '  Sprawdzono "adres"\nna miejscu  ')), {resolution, note: 'Sprawdzono "adres"\nna miejscu'});
    }
    assert.deepEqual(JSON.parse(incidentResolutionBody("FOUND", " ")), {resolution: "FOUND", note: null});
    for (const code of ["CANCELED", "STOLEN", "RETURN_CREATED", "DELIVERED_WITHOUT_SCAN", "REPACKED", "__proto__"]) {
        assert.throws(() => incidentResolutionBody(code as TerminalIncidentResolution, "note"), /działania/);
    }
    assert.throws(() => incidentResolutionBody("EXPLAINED", " "), /notatkę/);
    assert.throws(() => incidentResolutionBody("INVALID_REPORT", " "), /notatkę/);
    assert.throws(() => incidentResolutionBody("FOUND", " ".repeat(2001)), /2000/);
    assert.throws(() => incidentReopenBody(" "), /Powód/);
    assert.throws(() => incidentReopenBody("a".repeat(2001)), /2000/);
    assert.deepEqual(JSON.parse(incidentReopenBody("  Nowe ustalenia  ")), {reason: "Nowe ustalenia"});
});

test("decision drafts preserve optional empty notes and are discoverable without losing legacy comments", () => {
    const draft: IncidentCommentDraft = {...emptyIncidentCommentDraft(), action: {kind: "RESOLVE", resolution: "FOUND"}};
    assert.equal(incidentCommentDraftIsEmpty(draft), false);
    const restored = readIncidentCommentDraft(JSON.parse(JSON.stringify(draft)));
    assert.deepEqual(restored, draft);
    assert.notEqual(restored.action, draft.action);
    assert.deepEqual(listIncidentCommentDrafts([{key: incidentCommentDraftKey("server", 7, "1"), value: draft}], "server", 7).drafts, [{incidentId: "1", draft}]);
    assert.throws(() => readIncidentCommentDraft({...draft, action: {kind: "RESOLVE", resolution: "CANCELED"}}), /działania/);
    assert.throws(() => readIncidentCommentDraft({...draft, action: {kind: "UNKNOWN"}}), /działania/);
});

test("decisions fetch the exact current owner and state before posting and reject stale views", async () => {
    const assigned = {...record(1, "IN_PROGRESS"), assignee: {userId: {value: "7"}, username: "operator"}};
    const events: string[] = [];
    const client = {incident: async (id: string) => { events.push(`read:${id}`); return assigned; },
        resolveIncident: async (id: string, resolution: TerminalIncidentResolution, note: string) => { events.push(`resolve:${id}:${resolution}:${note}`); },
        reopenIncident: async (id: string, reason: string) => { events.push(`reopen:${id}:${reason}`); }};
    await decideAssignedIncident(client, "1", "7", {kind: "RESOLVE", resolution: "EXPLAINED"}, " Checked ", () => { events.push("current"); });
    assert.deepEqual(events, ["read:1", "current", "resolve:1:EXPLAINED:Checked"]);
    events.length = 0;
    for (const [id, owner] of [["2", "7"], ["1", "8"]]) {
        await assert.rejects(decideAssignedIncident(client, id, owner, {kind: "RESOLVE", resolution: "FOUND"}, ""));
    }
    await assert.rejects(decideAssignedIncident(client, "1", "7", {kind: "REOPEN"}, "reason"), /już otwarta/);
    await assert.rejects(decideAssignedIncident(client, "1", "7", {kind: "RESOLVE", resolution: "FOUND"}, "", () => { throw new Error("Closed view"); }), /Closed view/);
    const resolvedClient = {...client, incident: async () => ({...assigned, status: "RESOLVED" as const})};
    await assert.rejects(decideAssignedIncident(resolvedClient, "1", "7", {kind: "RESOLVE", resolution: "FOUND"}, ""), /już rozwiązana/);
    assert.equal(events.some((event) => event.startsWith("resolve:") || event.startsWith("reopen:")), false);
    await decideAssignedIncident(resolvedClient, "1", "7", {kind: "REOPEN"}, " New evidence ");
    assert.equal(events.at(-1), "reopen:1:New evidence");
    await assert.rejects(decideAssignedIncident({...client, incident: async () => ({...assigned, status: "NEW_STATUS" as Incident["status"]})}, "1", "7", {kind: "RESOLVE", resolution: "FOUND"}, ""), /aktualnego stanu/);
});

test("invalid decisions fail before reading or writing any server record", async () => {
    const client = {incident: async (): Promise<Incident> => assert.fail("Invalid decision must not read"),
        resolveIncident: async () => assert.fail("No mutation"), reopenIncident: async () => assert.fail("No mutation")};
    await assert.rejects(decideAssignedIncident(client, "1", "7", {kind: "RESOLVE", resolution: "STOLEN"} as IncidentDraftAction, "note"), /działania/);
    await assert.rejects(decideAssignedIncident(client, "1", "7", {kind: "RESOLVE", resolution: "EXPLAINED"}, " "), /notatkę/);
    await assert.rejects(decideAssignedIncident(client, "1", "7", {kind: "REOPEN"}, " "), /Powód/);
});

test("decision checkpoints freeze the action and text while persistence is pending", async () => {
    const draft: IncidentCommentDraft = {...emptyIncidentCommentDraft(), text: "Original", action: {kind: "RESOLVE", resolution: "EXPLAINED"}};
    let release: () => void = () => {};
    const checkpoint = new Promise<void>((resolve) => { release = resolve; });
    const events: string[] = [];
    const result = sendIncidentCommentDraft(draft, {persist: async (next) => { events.push(next.reviewRequired ? "marker" : "clear"); if (next.reviewRequired) { await checkpoint; } },
        send: async (text, action) => { assert.equal(text, "Original"); assert.deepEqual(action, {kind: "RESOLVE", resolution: "EXPLAINED"}); events.push("post"); }});
    draft.text = "Changed";
    if (draft.action?.kind === "RESOLVE") { draft.action.resolution = "FOUND"; }
    release();
    assert.deepEqual(await result, {cleared: true});
    assert.deepEqual(events, ["marker", "post", "clear"]);
});

test("uncertain decisions retain their action and block automatic replay after restore", async () => {
    const draft: IncidentCommentDraft = {...emptyIncidentCommentDraft(), action: {kind: "RESOLVE", resolution: "FOUND"}};
    let stored: IncidentCommentDraft = draft;
    let posts = 0;
    await assert.rejects(sendIncidentCommentDraft(draft, {persist: async (next) => { stored = structuredClone(next); }, send: async () => { posts++; throw new Error("Lost response"); }}), /Lost response/);
    const restored = readIncidentCommentDraft(stored);
    assert.equal(restored.reviewRequired, true); assert.deepEqual(restored.action, draft.action);
    await assert.rejects(sendIncidentCommentDraft(restored, {persist: async () => assert.fail("Must review"), send: async () => { posts++; }}), /sprawdź historię/);
    assert.equal(posts, 1);
    await assert.rejects(sendIncidentCommentDraft(draft, {persist: async () => { throw new Error("Full storage"); }, send: async () => assert.fail("No POST")}), /Full storage/);
});
