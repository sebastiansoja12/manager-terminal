import type {DeviceInformation, ScanMode} from "./types.ts";

const COURIER_MODES: ScanMode[] = ["COLLECT", "OUT_FOR_DELIVERY", "HANDOVER", "MISS", "REJECT", "RETURN"];

const WAREHOUSE_MODES: ScanMode[] = ["ACCEPT", "OUT_FOR_DELIVERY", "PALLET", "PALLET_UNLOAD"];

const ALL_MODES: ScanMode[] = [...COURIER_MODES, "ACCEPT", "PALLET", "PALLET_UNLOAD"];

// Mirrors the manager's TerminalUserRole: the server refuses any other process for these roles.
export const scanModesForRole = (role: string | null | undefined): ScanMode[] => {
    if (role === "WAREHOUSE") {
        return WAREHOUSE_MODES;
    }
    if (role === "SUPPLIER") {
        return COURIER_MODES;
    }
    return ALL_MODES;
};

export const roleAllowsMode = (role: string | null | undefined, mode: ScanMode) => scanModesForRole(role).includes(mode);

export const isWarehouseRole = (role: string | null | undefined) => role === "WAREHOUSE";

export const deviceUserTypeForRole = (role: string | null | undefined): DeviceInformation["deviceUserType"] =>
    isWarehouseRole(role) ? "WAREHOUSE" : "SUPPLIER";
