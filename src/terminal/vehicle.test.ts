import assert from "node:assert/strict";
import {test} from "node:test";
import {expiryState, findAssignedVehicle, formatMaxLoad, label, vehicleReadinessAlerts, vehicleReadinessReport, VEHICLE_TYPE_LABELS} from "./vehicle.ts";
import type {Carrier, SupplierProfile} from "./vehicle.ts";

const carrier = (carrierId: number, vehicleIds: number[]): Carrier => ({
    carrierId,
    name: `Przewoźnik ${carrierId}`,
    taxId: null,
    phone: null,
    email: null,
    defaultTransportType: "OWN_FLEET",
    active: true,
    vehicles: vehicleIds.map((vehicleId) => ({
        vehicleId,
        registrationNumber: `SK ${vehicleId}`,
        vehicleType: "VAN",
        trailerRegistrationNumber: null,
        maxLoadKg: 1200,
        active: true,
    })),
});

test("finds the carrier owning the supplier's vehicle", () => {
    const carriers = [carrier(1, [10, 11]), carrier(2, [20])];
    const assigned = findAssignedVehicle(carriers, {value: 20});
    assert.equal(assigned?.carrier.carrierId, 2);
    assert.equal(assigned?.vehicle.registrationNumber, "SK 20");
    assert.equal(findAssignedVehicle(carriers, {value: "11"})?.carrier.carrierId, 1);
    assert.equal(findAssignedVehicle(carriers, {value: 99}), null);
    assert.equal(findAssignedVehicle(carriers, null), null);
});

test("formats maximum load in kilograms or tonnes", () => {
    assert.equal(formatMaxLoad(850), "850 kg");
    assert.equal(formatMaxLoad(3500), "3,5 t");
    assert.equal(formatMaxLoad(null), null);
});

test("labels enum values and falls back to the raw value", () => {
    assert.equal(label(VEHICLE_TYPE_LABELS, "VAN"), "Dostawczy");
    assert.equal(label(VEHICLE_TYPE_LABELS, "HOVERCRAFT"), "HOVERCRAFT");
    assert.equal(label(VEHICLE_TYPE_LABELS, null), null);
});

test("describes document expiry", () => {
    const now = new Date("2026-10-23T12:00:00Z");
    assert.equal(expiryState("2026-10-01T00:00:00Z", now).tone, "danger");
    assert.equal(expiryState("2026-11-10T00:00:00Z", now).tone, "warning");
    assert.match(expiryState("2026-10-24T12:00:00Z", now).label, /^Wygasa za 1 dzień/);
    assert.equal(expiryState("2027-06-01T00:00:00Z", now).tone, "success");
    assert.equal(expiryState(null, now).tone, "neutral");
});

test("treats date-only documents as local calendar dates and never marks invalid dates as valid", () => {
    const now = new Date(2026, 10, 24, 23, 59);
    assert.equal(expiryState("2026-11-23", now).tone, "danger");
    assert.match(expiryState("2026-11-24", now).label, /^Wygasa dzisiaj/);
    assert.match(expiryState("2026-11-25", now).label, /^Wygasa za 1 dzień/);
    assert.equal(expiryState("2026-11-24T00:00:00", now).tone, "danger");
    for (const value of ["not-a-date", "2026-02-30", "2026-13-01", "2026-00-01", "2026-11-00", "2030-02-30T00:00:00Z", "01/02/2030"]) {
        assert.equal(expiryState(value, now).tone, "neutral");
        assert.match(expiryState(value, now).label, /Nieprawidłowa/);
    }
    assert.match(expiryState("2026-03-30", new Date(2026, 2, 28, 23)).label, /^Wygasa za 2 dni/);
    assert.match(expiryState("2028-02-29", new Date(2028, 1, 28)).label, /^Wygasa za 1 dzień/);
});

const profile = (overrides: Partial<SupplierProfile> = {}): SupplierProfile => ({
    supplierId: "7", supplierCode: {value: "COURIER-7"}, firstName: "PRIVATE_FIRST", lastName: "PRIVATE_LAST",
    telephoneNumber: "PRIVATE_PHONE", email: "PRIVATE_EMAIL", departmentCode: {value: "KRK"}, status: "ACTIVE", vehicleId: {value: "10"},
    driverLicense: {number: "PRIVATE_LICENSE", acquiredDate: "2020-01-01", drivingLicenseExpiryDate: "2030-01-01"},
    ...overrides,
});

test("summarizes assignment and document warnings without assuming every courier needs ADR", () => {
    const now = new Date(2026, 10, 24, 12);
    const assigned = findAssignedVehicle([carrier(1, [10])], {value: "10"})!;
    assert.deepEqual(vehicleReadinessAlerts(profile(), assigned, now), []);
    assert.deepEqual(vehicleReadinessAlerts(profile({vehicleId: null, driverLicense: null}), null, now).map((alert) => alert.id), ["vehicle", "license"]);
    assigned.vehicle.active = false;
    assigned.carrier.active = false;
    const alerts = vehicleReadinessAlerts(profile({driverLicense: {...profile().driverLicense!, drivingLicenseExpiryDate: "2026-12-01"},
        dangerousGoodCertification: {certificateNumber: "PRIVATE_ADR", issueDate: "2020-01-01", expiryDate: "2030-01-01", authority: "PRIVATE_AUTHORITY", valid: false}}), assigned, now);
    assert.deepEqual(alerts.map((alert) => [alert.id, alert.tone]), [["vehicle", "danger"], ["carrier", "danger"], ["adr", "danger"], ["license", "warning"]]);
    assert.equal(vehicleReadinessAlerts(profile({driverLicense: {...profile().driverLicense!, drivingLicenseExpiryDate: "broken"}}), findAssignedVehicle([carrier(1, [10])], {value: 10}), now)[0].tone, "warning");
});

test("vehicle reports contain assignment warnings but exclude driver's identity and document numbers", () => {
    const report = vehicleReadinessReport(profile({dangerousGoodCertification: {
        certificateNumber: "PRIVATE_ADR", issueDate: null, expiryDate: "2026-11-01", authority: "PRIVATE_AUTHORITY", valid: false,
    }}), findAssignedVehicle([carrier(1, [10])], {value: 10}), "2026-11-24T08:00:00Z", new Date(2026, 10, 24, 12));
    assert.match(report, /SK 10/);
    assert.match(report, /Certyfikat oznaczono/);
    assert.doesNotMatch(report, /PRIVATE_/);
    assert.match(report, /nie potwierdza stanu technicznego/);
});
