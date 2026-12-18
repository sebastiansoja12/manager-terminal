import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {registerHooks, stripTypeScriptTypes} from "node:module";
import {test} from "node:test";

const sourceRoot = new URL("../", import.meta.url).href;
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (context.parentURL?.startsWith(sourceRoot) && specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
            return nextResolve(`${specifier}.ts`, context);
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url.startsWith(sourceRoot) && url.endsWith(".ts")) {
            return {format: "module", shortCircuit: true,
                source: stripTypeScriptTypes(readFileSync(new URL(url), "utf8"), {mode: "transform", sourceUrl: url})};
        }
        return nextLoad(url, context);
    },
});
const {ApiError, ManagerClient} = await import("./client.ts");
hooks.deregister();

test("assigned incident requests always constrain the operator scope and preserve large assignee IDs", async (context) => {
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        const url = new URL(String(input));
        assert.equal(options.method, "GET"); assert.equal(url.pathname, "/incidents");
        assert.equal(url.searchParams.get("assignedToMe"), "true"); assert.equal(url.searchParams.get("page"), "2");
        assert.equal(url.searchParams.get("size"), "20");
        return new Response('{"incidents":[{"assignee":{"userId":{"value":6047483447382963523}}}],"page":2,"size":20,"totalElements":41}', {headers: {"Content-Type": "application/json"}});
    });
    const result = await new ManagerClient("https://manager.invalid").myIncidents(2);
    assert.equal(result.incidents[0].assignee?.userId.value, "6047483447382963523");
});

test("incident cards fetch the exact encoded ID and submit comments with CSRF and escaped text", async (context) => {
    const calls: string[] = [];
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        const path = new URL(String(input)).pathname;
        calls.push(path);
        if (path === "/auth/csrf") { return Response.json({token: "test-csrf"}); }
        if (options.method === "GET") { return new Response('{"incidentId":{"value":6047483447382963523}}', {headers: {"Content-Type": "application/json"}}); }
        assert.equal((options.headers as Record<string, string>)["X-XSRF-TOKEN"], "test-csrf");
        assert.deepEqual(JSON.parse(String(options.body)), {text: 'Karton "otwarty"\nSprawdzono'});
        return new Response(null, {status: 204});
    });
    const client = new ManagerClient("https://manager.invalid");
    assert.equal((await client.incident("incident/1")).incidentId.value, "6047483447382963523");
    await client.commentIncident("incident/1", ' Karton "otwarty"\nSprawdzono ');
    assert.deepEqual(calls, ["/incidents/incident%2F1", "/auth/csrf", "/incidents/incident%2F1/comments"]);
});

test("pallet lookup encodes the scanned number and preserves exact shipment IDs", async (context) => {
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        assert.equal(String(input), "https://manager.invalid/pallets/tracking/PAL%2F1%3F");
        assert.equal(options.method, "GET");
        return new Response('{"palletId":"pallet-1","trackingNumber":"PAL/1?","shipmentIds":[6047483447382963523]}', {
            headers: {"Content-Type": "application/json"},
        });
    });
    const result = await new ManagerClient("https://manager.invalid").palletByTrackingNumber("PAL/1?");
    assert.deepEqual(result.shipmentIds, ["6047483447382963523"]);
});

test("delivery pallet lookup uses the pallet ID without altering it", async (context) => {
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        assert.equal(String(input), "https://manager.invalid/pallets/6047483447382963523");
        assert.equal(options.method, "GET");
        return new Response('{"palletId":"6047483447382963523","trackingNumber":"PAL-1","shipmentIds":[6047483447382963524]}', {
            headers: {"Content-Type": "application/json"},
        });
    });
    const result = await new ManagerClient("https://manager.invalid").palletById("6047483447382963523");
    assert.equal(result.trackingNumber, "PAL-1");
    assert.deepEqual(result.shipmentIds, ["6047483447382963524"]);
});

test("history and relationship lookups encode identifiers and preserve large historical user IDs", async (context) => {
    const paths: string[] = [];
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        paths.push(new URL(String(input)).pathname);
        assert.equal(options.method, "GET");
        return new Response('[{"userId":6047483447382963523}]', {headers: {"Content-Type": "application/json"}});
    });
    const client = new ManagerClient("https://manager.invalid");
    assert.equal((await client.deliveryHistory("delivery/1"))[0].userId, "6047483447382963523");
    await client.relatedDeliveries("delivery/1");
    await client.palletHistory("pallet/1");
    assert.deepEqual(paths, ["/deliveries/delivery%2F1/history", "/deliveries/delivery%2F1/related", "/pallets/pallet%2F1/history"]);
});

test("pickup point searches request later pages while retaining active collection filters", async (context) => {
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        assert.equal(url.pathname, "/pickup-points");
        assert.equal(url.searchParams.get("page"), "2");
        assert.equal(url.searchParams.get("status"), "ACTIVE");
        assert.equal(url.searchParams.get("capability"), "COLLECTION");
        assert.equal(url.searchParams.get("query"), "Łódź");
        return Response.json({items: [], page: 2, totalPages: 3});
    });
    await new ManagerClient("https://manager.invalid").pickupPoints("Łódź", true, 2);
});

test("confirmed logout reports network failures while ordinary logout retains its existing behavior", async (context) => {
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
        if (String(input).endsWith("/auth/csrf")) {
            return Response.json({token: "test-csrf"});
        }
        throw new TypeError("Network unavailable");
    });
    const client = new ManagerClient("https://manager.invalid");
    await assert.rejects(client.logout(true), (error: unknown) => error instanceof ApiError && error.status === 0);
    await assert.doesNotReject(client.logout());
});

test("confirmed logout accepts server acknowledgment and sends the CSRF token", async (context) => {
    const calls: string[] = [];
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        const path = new URL(String(input)).pathname;
        calls.push(path);
        if (path === "/auth/csrf") {
            return Response.json({token: "test-csrf"});
        }
        assert.equal(options.method, "POST");
        assert.equal((options.headers as Record<string, string>)["X-XSRF-TOKEN"], "test-csrf");
        assert.equal(options.credentials, "include");
        return new Response(null, {status: 204});
    });
    await new ManagerClient("https://manager.invalid").logout(true);
    assert.deepEqual(calls, ["/auth/csrf", "/auth/logout"]);
});

test("confirmed logout propagates server rejection rather than pretending the session was closed", async (context) => {
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => String(input).endsWith("/auth/csrf")
        ? Response.json({token: "test-csrf"}) : new Response("Unavailable", {status: 503}));
    await assert.rejects(new ManagerClient("https://manager.invalid").logout(true),
        (error: unknown) => error instanceof ApiError && error.status === 503);
});

test("ending the device operator session sends the pair key and awaits acknowledgment", async (context) => {
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        if (String(input).endsWith("/auth/csrf")) {
            return Response.json({token: "test-csrf"});
        }
        assert.equal(new URL(String(input)).pathname, "/devices/current-user/sessions");
        assert.equal(options.method, "DELETE");
        assert.equal((options.headers as Record<string, string>)["X-DEVICE-PAIR-KEY"], "test-pair-key");
        return new Response(null, {status: 204});
    });
    await new ManagerClient("https://manager.invalid").endOperatorSession("test-pair-key");
});

test("photo uploads use multipart JPEG data without overriding the generated multipart boundary", async (context) => {
    const localFetch = globalThis.fetch;
    let uploaded = false;
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options?: RequestInit) => {
        if (String(input).startsWith("data:")) {
            return localFetch(input, options);
        }
        if (String(input).endsWith("/auth/csrf")) {
            return Response.json({token: "test-csrf"});
        }
        assert.equal(new URL(String(input)).pathname, "/shipments/42/photos");
        assert.equal((options!.headers as Record<string, string>)["Content-Type"], undefined);
        assert.equal(options!.body instanceof FormData, true);
        const file = (options!.body as FormData).get("file") as File;
        assert.equal(file.type, "image/jpeg");
        assert.equal(file.size, 4);
        assert.match(file.name, /^incydent-9-\d+\.jpg$/);
        uploaded = true;
        return Response.json({documentId: "test-document"}, {status: 201});
    });
    await new ManagerClient("https://manager.invalid").uploadIncidentPhoto("42", "9", {
        uri: "data:image/jpeg;base64,/9j/AA==", base64: "/9j/AA==", capturedAt: "2026-11-24T10:00:00Z",
    });
    assert.equal(uploaded, true);
});

test("communications use current-account announcements and the public maintenance contract without admin endpoints", async (context) => {
    const paths: string[] = [];
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        const path = new URL(String(input)).pathname;
        paths.push(path); assert.equal(options.method, "GET");
        if (path === "/announcements/current") { return new Response('[{"id":6047483447382963523,"title":null,"message":"Maintenance","severity":"CRITICAL","validFrom":null,"validTo":null,"updatedAt":"2026-11-24T12:00:00.123456789Z"}]'); }
        if (path === "/maintenance") { return Response.json({enabled: true, message: "Work in progress"}); }
        assert.fail(`Unexpected endpoint: ${path}`);
    });
    const client = new ManagerClient("https://manager.invalid");
    assert.equal((await client.currentAnnouncements())[0].id, "6047483447382963523");
    assert.deepEqual(await client.maintenanceStatus(), {enabled: true, message: "Work in progress"});
    assert.deepEqual(paths, ["/announcements/current", "/maintenance"]);
});

test("maintenance read failures remain errors rather than a disabled maintenance mode", async (context) => {
    context.mock.method(globalThis, "fetch", async () => new Response("Unavailable", {status: 503}));
    await assert.rejects(new ManagerClient("https://manager.invalid").maintenanceStatus(), (error: unknown) => error instanceof ApiError && error.status === 503);
});


test("incident decisions encode IDs and send the backend resolution and reopen bodies with CSRF", async (context) => {
    const writes: {path: string; body: unknown}[] = [];
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        const path = new URL(String(input)).pathname;
        if (path === "/auth/csrf") { return Response.json({token: "csrf"}); }
        assert.equal(options.method, "POST");
        assert.equal((options.headers as Record<string, string>)["X-XSRF-TOKEN"], "csrf");
        writes.push({path, body: JSON.parse(String(options.body))});
        return new Response(null, {status: 204});
    });
    const client = new ManagerClient("https://manager.invalid");
    await client.resolveIncident("case/1", "EXPLAINED", '  Poprawiono "adres"\nna miejscu  ');
    await client.reopenIncident("case/1", "  Nowe ustalenia  ");
    await client.resolveIncident("case/1", "FOUND", " ");
    assert.deepEqual(writes, [
        {path: "/incidents/case%2F1/resolve", body: {resolution: "EXPLAINED", note: 'Poprawiono "adres"\nna miejscu'}},
        {path: "/incidents/case%2F1/reopen", body: {reason: "Nowe ustalenia"}},
        {path: "/incidents/case%2F1/resolve", body: {resolution: "FOUND", note: null}},
    ]);
    await assert.rejects(client.resolveIncident("1", "CANCELED" as "FOUND", "note"), /działania/);
    await assert.rejects(client.reopenIncident("1", " "), /Powód/);
    assert.equal(writes.length, 3);
});


test("own region profile requests encode the supplier code and preserve the exact configured supplier ID", async (context) => {
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        assert.equal(options.method, "GET"); assert.equal(new URL(String(input)).pathname, "/suppliers/by-suppliercode/K%2F100");
        return new Response('{"supplierId":6047483447382963523,"supplierCode":{"value":"K/100"},"deliveryArea":{"postalCodes":["00-001"]}}');
    });
    const profile = await new ManagerClient("https://manager.invalid").supplierProfile("K/100");
    assert.equal(profile.supplierId, "6047483447382963523");
    assert.deepEqual(profile.deliveryArea?.postalCodes, ["00-001"]);
});

test("lookupReturnPickup posts the token in the JSON body and surfaces the server message", async (context) => {
    let status = 200;
    const calls: {path: string; method?: string; body: unknown}[] = [];
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        const path = new URL(String(input)).pathname;
        if (path === "/auth/csrf") { return Response.json({token: "test-csrf"}); }
        calls.push({path, method: options.method, body: JSON.parse(String(options.body))});
        if (status === 409) { return new Response('{"message":"Ten zwrot został już odebrany."}', {status, headers: {"Content-Type": "application/json"}}); }
        return new Response('{"originalTrackingNumber":"FTM-5","returnShipmentId":{"value":42},"returnTrackingNumber":"FTM-RET-5","label":{"sender":{"name":"A","street":"S","postalCode":"00-001","city":"C","countryCode":"PL"},"recipient":{"name":"B","street":"S","postalCode":"00-001","city":"C","countryCode":"PL"},"barcodeValue":"FTM-RET-5"}}');
    });
    const client = new ManagerClient("https://manager.invalid");
    const pickup = await client.lookupReturnPickup("FTM-5", "012345", "TL:1");
    assert.equal(pickup.returnTrackingNumber, "FTM-RET-5");
    assert.deepEqual(calls[0], {path: "/terminal/returns/lookup", method: "POST", body: {trackingNumber: "FTM-5", returnToken: "012345", deviceId: "TL:1"}});
    status = 409;
    await assert.rejects(client.lookupReturnPickup(null, "012345", "TL:1"), (error: Error) => error.message === "Ten zwrot został już odebrany.");
});

test("handoverRequirements reads the flag from the terminal requirements endpoint", async (context) => {
    const calls: {path: string; method?: string}[] = [];
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        calls.push({path: new URL(String(input)).pathname, method: options.method});
        return Response.json({handoverTokenRequired: true});
    });
    assert.deepEqual(await new ManagerClient("https://manager.invalid").handoverRequirements(), {handoverTokenRequired: true});
    assert.deepEqual(calls, [{path: "/terminal/handover/requirements", method: "GET"}]);
});

test("a handover sends how each shipment was identified and reads the error code of a refused one", async (context) => {
    let body = "";
    context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options: RequestInit) => {
        if (new URL(String(input)).pathname !== "/ws") {
            return new Response('{"token":"csrf","headerName":"X-XSRF-TOKEN"}', {headers: {"Content-Type": "application/json"}});
        }
        body = String(options.body);
        assert.match(String(new Headers(options.headers).get("SOAPAction")), /processHandover/);
        return new Response(`<Envelope><Body><HandoverResponse><ProcessId>p-1</ProcessId><Success>false</Success><HandoverResponseDetails>`
            + `<HandoverResponseDetail><TrackingNumber>FTM-1</TrackingNumber><Success>false</Success><ErrorCode>REQUEST_REJECTED</ErrorCode></HandoverResponseDetail>`
            + `<HandoverResponseDetail><TrackingNumber>FTM-2</TrackingNumber><Success>false</Success><ErrorCode>SCAN_REQUIRED</ErrorCode></HandoverResponseDetail>`
            + `</HandoverResponseDetails></HandoverResponse></Body></Envelope>`, {headers: {"Content-Type": "text/xml"}});
    });
    const result = await new ManagerClient("https://manager.invalid").sendScans("HANDOVER",
        {version: "1.0.0", deviceId: "TL:1", responsibleUser: "courier", departmentCode: "KT1", pairKey: "test", deviceUserType: "SUPPLIER", deviceType: "MOBILE"},
        [{code: "FTM-1", scannedAt: "", identificationMethod: "SCANNED"}, {code: "FTM-2", scannedAt: "", identificationMethod: "MANUAL"}],
        {supplierCode: "", rejectReason: "", returnToken: "", recipientName: "", signature: ""});
    assert.match(body, /FTM-1<\/TrackingNumber><IdentificationMethod>SCANNED</);
    assert.match(body, /FTM-2<\/TrackingNumber><IdentificationMethod>MANUAL</);
    assert.deepEqual(result.details.map((detail) => detail.errorCode), ["REQUEST_REJECTED", "SCAN_REQUIRED"]);
});
