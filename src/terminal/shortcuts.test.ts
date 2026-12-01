import assert from "node:assert/strict";
import {test} from "node:test";
import {readShortcutIds, toggleShortcut} from "./shortcuts.ts";
import type {ShortcutId} from "./shortcuts.ts";

test("restores only allowed internal tools, removing duplicate and arbitrary destinations", () => {
    assert.deepEqual(readShortcutIds(["my-route", "https://private.invalid", "my-route", "__proto__", "pallet-check", 23]), ["my-route", "pallet-check"]);
    assert.deepEqual(readShortcutIds(null), []);
    assert.deepEqual(readShortcutIds({path: "/deliveries"}), []);
});
test("keeps four shortcuts in chosen order and does not mutate stored preferences", () => {
    const selected: ShortcutId[] = ["my-route", "load-check", "deliveries", "pallet-check"];
    assert.deepEqual(readShortcutIds([...selected, "history"]), selected);
    assert.throws(() => toggleShortcut(selected, "history"), /czterech/);
    assert.deepEqual(toggleShortcut(selected, "load-check"), ["my-route", "deliveries", "pallet-check"]);
    assert.deepEqual(toggleShortcut([], "history"), ["history"]);
    assert.equal(selected.length, 4);
});
