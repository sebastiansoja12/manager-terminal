export type SignaturePoint = {x: number; y: number};
const round = (value: number) => Math.round(value * 10) / 10;
export const signatureStrokePath = (stroke: SignaturePoint[]) => (stroke.length === 1 ? [stroke[0], stroke[0]] : stroke)
    .map((point, index) => `${index ? "L" : "M"}${round(point.x)} ${round(point.y)}`).join(" ");
export const signatureSvg = (strokes: SignaturePoint[][], width: number, height: number) => (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.round(width)} ${Math.round(height)}">`
    + strokes.filter((stroke) => stroke.length).map((stroke) => `<path d="${signatureStrokePath(stroke)}" fill="none" stroke="#000" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`).join("")
    + "</svg>"
);

// Render only the numeric strokes produced by the terminal, never arbitrary SVG markup or references.
export const readSignaturePreview = (value: unknown): {width: number; height: number; paths: string[]} | null => {
    if (typeof value !== "string" || value.length > 256000) { return null; }
    const root = value.trim().match(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d{1,5}) (\d{1,5})">([\s\S]*)<\/svg>$/);
    if (!root) { return null; }
    const width = Number(root[1]);
    const height = Number(root[2]);
    if (width <= 0 || height <= 0 || width > 10000 || height > 10000) { return null; }
    const matches = [...root[3].matchAll(/<path d="([^"]*)" fill="none" stroke="#000" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"\/>/g)];
    if (!matches.length || matches.length > 512 || matches.map((match) => match[0]).join("") !== root[3]) { return null; }
    const number = "\\d{1,5}(?:\\.\\d{1,3})?";
    const grammar = new RegExp(`^M${number} ${number}(?: L${number} ${number})+$`);
    const paths = matches.map((match) => match[1]);
    for (const path of paths) {
        if (!grammar.test(path)) { return null; }
        const points = path.replace(/[ML]/g, "").split(" ").filter(Boolean).map(Number);
        if (points.some((coordinate, index) => !Number.isFinite(coordinate) || coordinate > (index % 2 ? height : width) + 1)) { return null; }
    }
    return {width, height, paths};
};
