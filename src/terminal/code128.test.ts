import assert from "node:assert/strict";
import {test} from "node:test";
import {code128Bars, code128Symbols} from "./code128.ts";

test("code128Symbols encodes start B, data, checksum and stop", () => {
    assert.deepEqual(code128Symbols("A1"), [104, 33, 17, 68, 106]);
});

test("code128Bars widths cover 11 modules per symbol plus the 13-module stop", () => {
    const bars = code128Bars("A1");
    assert.equal(bars.reduce((sum, width) => sum + width, 0), 11 * 4 + 13);
    assert.deepEqual(bars.slice(0, 6), [2, 1, 1, 2, 1, 4]);
    assert.deepEqual(bars.slice(-7), [2, 3, 3, 1, 1, 1, 2]);
});

test("code128Symbols rejects characters outside Code 128 B", () => {
    assert.throws(() => code128Symbols("zażółć"));
    assert.throws(() => code128Symbols(""));
});
