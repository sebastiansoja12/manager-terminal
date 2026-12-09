import assert from "node:assert/strict";
import {test} from "node:test";
import {deviceUserTypeForRole, roleAllowsMode, scanModesForRole} from "./roles.ts";

test("warehouse staff get only warehouse operations", () => {
    assert.deepEqual(scanModesForRole("WAREHOUSE"), ["ACCEPT", "OUT_FOR_DELIVERY", "PALLET", "PALLET_UNLOAD"]);
    assert.equal(roleAllowsMode("WAREHOUSE", "HANDOVER"), false);
    assert.equal(roleAllowsMode("WAREHOUSE", "COLLECT"), false);
});

test("couriers get delivery operations without warehouse ones", () => {
    assert.equal(roleAllowsMode("SUPPLIER", "HANDOVER"), true);
    assert.equal(roleAllowsMode("SUPPLIER", "ACCEPT"), false);
    assert.equal(roleAllowsMode("SUPPLIER", "PALLET"), false);
});

test("other roles keep every operation", () => {
    assert.equal(scanModesForRole("MANAGER").length, 9);
    assert.equal(scanModesForRole(null).length, 9);
});

test("only warehouse staff report the warehouse device user type", () => {
    assert.equal(deviceUserTypeForRole("WAREHOUSE"), "WAREHOUSE");
    assert.equal(deviceUserTypeForRole("SUPPLIER"), "SUPPLIER");
    assert.equal(deviceUserTypeForRole(undefined), "SUPPLIER");
});
