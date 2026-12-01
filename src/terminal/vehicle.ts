export type Wrapped<T> = {value: T} | null;

export type SupplierProfile = {
    supplierId: number | string;
    supplierCode: Wrapped<string>;
    firstName: string | null;
    lastName: string | null;
    telephoneNumber: string | null;
    email: string | null;
    departmentCode: Wrapped<string>;
    status: string | null;
    vehicleId: Wrapped<number | string>;
    dangerousGoodCertification?: {
        certificateNumber: string | null;
        issueDate: string | null;
        expiryDate: string | null;
        authority: string | null;
        valid: boolean;
    } | null;
    driverLicense?: {number: string | null; acquiredDate: string | null; drivingLicenseExpiryDate: string | null} | null;
    deliveryArea?: {
        areaName: string | null;
        city: string | null;
        district: string | null;
        municipality: string | null;
        region: string | null;
        country: string | null;
        postalCodes: string[] | null;
    } | null;
};

export type CarrierVehicle = {
    vehicleId: number | string;
    registrationNumber: string;
    brand?: string | null;
    model?: string | null;
    vehicleType: string | null;
    trailerRegistrationNumber: string | null;
    maxLoadKg: number | null;
    active: boolean;
};

export type Carrier = {
    carrierId: number | string;
    name: string;
    taxId: string | null;
    phone: string | null;
    email: string | null;
    defaultTransportType: string | null;
    active: boolean;
    vehicles: CarrierVehicle[];
};

export type AssignedVehicle = {vehicle: CarrierVehicle; carrier: Carrier};

export const VEHICLE_TYPE_LABELS: Record<string, string> = {
    VAN: "Dostawczy",
    TRUCK: "Ciężarowy",
    SEMI_TRAILER: "Naczepa",
    REFRIGERATED_TRUCK: "Chłodnia",
    OTHER: "Inny",
};

export const TRANSPORT_TYPE_LABELS: Record<string, string> = {
    OWN_FLEET: "Flota własna",
    EXTERNAL_CARRIER: "Przewoźnik zewnętrzny",
    COURIER_SERVICE: "Usługa kurierska",
};

export const label = (labels: Record<string, string>, value: string | null | undefined) =>
    value ? labels[value] || value : null;

// The supplier only stores a vehicle id, so the vehicle and its carrier are found among all carriers.
export const findAssignedVehicle = (carriers: Carrier[], vehicleId: Wrapped<number | string>): AssignedVehicle | null => {
    if (!vehicleId || vehicleId.value === null || vehicleId.value === undefined) {
        return null;
    }
    const wanted = String(vehicleId.value);
    for (const carrier of carriers) {
        const vehicle = (carrier.vehicles || []).find((candidate) => String(candidate.vehicleId) === wanted);
        if (vehicle) {
            return {vehicle, carrier};
        }
    }
    return null;
};

export const vehicleMakeModel = (vehicle: CarrierVehicle) =>
    [vehicle.brand, vehicle.model].map((part) => part?.trim()).filter(Boolean).join(" ") || null;

export const formatMaxLoad = (kilograms: number | null | undefined) => {
    if (kilograms === null || kilograms === undefined) {
        return null;
    }
    return kilograms >= 1000
        ? `${(kilograms / 1000).toLocaleString("pl-PL", {maximumFractionDigits: 2})} t`
        : `${kilograms.toLocaleString("pl-PL", {maximumFractionDigits: 0})} kg`;
};

export type ExpiryState = {tone: "success" | "warning" | "danger" | "neutral"; label: string};

const DAY_MS = 24 * 60 * 60 * 1000;

export const expiryState = (iso: string | null | undefined, now: Date = new Date(), warningDays = 30): ExpiryState => {
    if (!iso) {
        return {tone: "neutral", label: "Brak daty ważności"};
    }
    const parts = /^(\d{4})-(\d{2})-(\d{2})(?=$|T)/.exec(iso);
    if (!parts) { return {tone: "neutral", label: "Nieprawidłowa data ważności"}; }
    const [year, month, day] = parts.slice(1).map(Number);
    const calendarDate = new Date(0);
    calendarDate.setFullYear(year, month - 1, day);
    calendarDate.setHours(0, 0, 0, 0);
    const dateOnly = iso.length === 10;
    const date = dateOnly ? calendarDate : new Date(iso);
    if (calendarDate.getFullYear() !== year || calendarDate.getMonth() !== month - 1 || calendarDate.getDate() !== day
        || !Number.isFinite(date.getTime()) || !Number.isFinite(now.getTime())) {
        return {tone: "neutral", label: "Nieprawidłowa data ważności"};
    }
    const daysLeft = dateOnly
        ? Math.round((Date.UTC(year, month - 1, day) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / DAY_MS)
        : Math.ceil((date.getTime() - now.getTime()) / DAY_MS);
    const expired = dateOnly ? daysLeft < 0 : date.getTime() < now.getTime();
    const formatted = date.toLocaleDateString("pl-PL", {day: "numeric", month: "long", year: "numeric"});
    if (expired) {
        return {tone: "danger", label: `Wygasło ${formatted}`};
    }
    if (daysLeft === 0) { return {tone: "warning", label: `Wygasa dzisiaj (${formatted})`}; }
    if (daysLeft <= warningDays) {
        return {tone: "warning", label: `Wygasa za ${daysLeft} ${daysLeft === 1 ? "dzień" : "dni"} (${formatted})`};
    }
    return {tone: "success", label: `Ważne do ${formatted}`};
};

export type VehicleAlert = {id: string; title: string; description: string; tone: "danger" | "warning"};

export const vehicleReadinessAlerts = (profile: SupplierProfile, assigned: AssignedVehicle | null, now = new Date()): VehicleAlert[] => {
    const alerts: VehicleAlert[] = [];
    if (!assigned) {
        alerts.push({id: "vehicle", title: "Sprawdź przypisanie pojazdu", tone: "warning", description: profile.vehicleId
            ? "Przypisanego pojazdu nie znaleziono u przewoźników." : "Kurier nie ma przypisanego pojazdu."});
    } else {
        if (!assigned.vehicle.active) { alerts.push({id: "vehicle", title: "Pojazd jest nieaktywny", tone: "danger", description: assigned.vehicle.registrationNumber}); }
        if (!assigned.carrier.active) { alerts.push({id: "carrier", title: "Przewoźnik jest nieaktywny", tone: "danger", description: assigned.carrier.name}); }
    }
    const license = profile.driverLicense;
    const licenseState = expiryState(license?.drivingLicenseExpiryDate, now);
    if (!license?.number || licenseState.tone !== "success") {
        alerts.push({id: "license", title: "Sprawdź prawo jazdy", tone: licenseState.tone === "danger" ? "danger" : "warning",
            description: license?.number ? licenseState.label : "W managerze nie zapisano numeru prawa jazdy."});
    }
    const adr = profile.dangerousGoodCertification;
    if (adr) {
        const state = expiryState(adr.expiryDate, now);
        if (!adr.valid || !adr.certificateNumber || state.tone !== "success") {
            alerts.push({id: "adr", title: "Sprawdź certyfikat ADR", tone: !adr.valid || state.tone === "danger" ? "danger" : "warning",
                description: !adr.valid ? "Certyfikat oznaczono w managerze jako nieważny." : !adr.certificateNumber ? "Brak numeru certyfikatu w managerze." : state.label});
        }
    }
    return alerts.sort((left, right) => Number(right.tone === "danger") - Number(left.tone === "danger"));
};

export const vehicleReadinessReport = (profile: SupplierProfile, assigned: AssignedVehicle | null, loadedAt: string, now = new Date()) => {
    const alerts = vehicleReadinessAlerts(profile, assigned, now);
    return ["Manager Terminal — dane pojazdu i uprawnień", `Utworzono: ${now.toLocaleString("pl-PL")}`, `Dane z: ${loadedAt}`,
        `Pojazd: ${assigned?.vehicle.registrationNumber || "nie ustalono"}`, `Przewoźnik: ${assigned?.carrier.name || "nie ustalono"}`,
        `Uwagi do sprawdzenia: ${alerts.length}`, ...alerts.map((alert) => `- ${alert.title}: ${alert.description}`),
        "Raport danych z managera nie potwierdza stanu technicznego pojazdu ani uprawnień do konkretnego przewozu.",
    ].join("\n");
};
