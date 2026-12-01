import assert from "node:assert/strict";
import {test} from "node:test";
import {readSignaturePreview, signatureStrokePath, signatureSvg} from "./signature.ts";

test("serializes terminal signatures without changing the existing SVG format", () => {
    assert.equal(signatureSvg([[{x: 10.14, y: 20.26}, {x: 30, y: 40}], []], 390, 240),
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 390 240"><path d="M10.1 20.3 L30 40" fill="none" stroke="#000" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>');
    assert.equal(signatureStrokePath([{x: 1, y: 2}]), "M1 2 L1 2");
});
test("reads only numeric terminal strokes and preserves single taps and rounded canvas edges", () => {
    const svg = signatureSvg([[{x: 0, y: 0}], [{x: 390.4, y: 240}, {x: 20, y: 30}]], 390.4, 240);
    assert.deepEqual(readSignaturePreview(svg), {width: 390, height: 240, paths: ["M0 0 L0 0", "M390.4 240 L20 30"]});
    assert.equal(readSignaturePreview(signatureSvg([], 390, 240)), null);
});
test("rejects arbitrary SVG elements, links, scripts, attributes and entity declarations", () => {
    const safe = signatureSvg([[{x: 1, y: 2}, {x: 3, y: 4}]], 100, 100);
    const unsafe = [
        safe.replace("</svg>", '<script>alert(1)</script></svg>'),
        safe.replace("</svg>", '<image href="https://private.invalid"/></svg>'),
        safe.replace("<svg ", '<svg onload="alert(1)" '),
        safe.replace('fill="none"', 'fill="url(https://private.invalid)"'),
        safe.replace('d="M1 2 L3 4"', 'd="M1 2 L3 4" onclick="alert(1)"'),
        '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///secret">]>' + safe,
        safe.replace("M1 2 L3 4", "&x;"),
    ];
    for (const value of unsafe) { assert.equal(readSignaturePreview(value), null); }
});
test("rejects oversized or malformed signatures without sending arbitrary path data to the renderer", () => {
    const safe = signatureSvg([[{x: 1, y: 2}, {x: 3, y: 4}]], 100, 100);
    for (const value of [null, undefined, "x".repeat(256001), safe.replace("M1 2 L3 4", "MNaN 0 L1 2"),
        safe.replace("M1 2 L3 4", "M1 2 C3 4 5 6 7 8"), safe.replace("M1 2 L3 4", "M1 2 L1000 1000"),
        safe.replace("0 0 100 100", "0 0 0 100"), safe.replace("0 0 100 100", "0 0 99999 100")]) {
        assert.equal(readSignaturePreview(value), null);
    }
});
