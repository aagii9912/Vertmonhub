// @vitest-environment node
import { inflateSync, crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { glowPng, gradientPng, gradientPngBytes } from '../deck-gradient';

/** PNG-ийн хэсгүүд: [төрөл, өгөгдөл]; CRC бүрийг шалгана. */
function chunks(bytes: Buffer): Array<[string, Buffer]> {
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const out: Array<[string, Buffer]> = [];
    for (let offset = 8; offset < bytes.length;) {
        const length = bytes.readUInt32BE(offset);
        const body = bytes.subarray(offset + 4, offset + 8 + length);
        expect(bytes.readUInt32BE(offset + 8 + length), body.subarray(0, 4).toString()).toBe(crc32(body));
        out.push([body.subarray(0, 4).toString(), body.subarray(4)]);
        offset += 12 + length;
    }
    return out;
}

describe('deck gradient overlay (PNG without a canvas)', () => {
    it('writes a valid RGBA PNG: one row for a horizontal gradient, one column for a vertical one', () => {
        const [ihdr, idat, iend] = chunks(Buffer.from(gradientPngBytes('0E1A3A', [1, 0.5, 0], 'x')));
        expect(ihdr[0]).toBe('IHDR');
        expect([ihdr[1].readUInt32BE(0), ihdr[1].readUInt32BE(4), ...ihdr[1].subarray(8)]).toEqual([3, 1, 8, 6, 0, 0, 0]);
        // zlib (adler32 шалгагдана) → шүүлтүүрийн байт + пиксел бүр RGBA.
        expect([...inflateSync(idat[1])]).toEqual([0, 0x0e, 0x1a, 0x3a, 255, 0x0e, 0x1a, 0x3a, 128, 0x0e, 0x1a, 0x3a, 0]);
        expect(iend[0]).toBe('IEND');

        const vertical = chunks(Buffer.from(gradientPngBytes('FFFFFF', [0, 1], 'y')));
        expect([vertical[0][1].readUInt32BE(0), vertical[0][1].readUInt32BE(4)]).toEqual([1, 2]);
        expect([...inflateSync(vertical[1][1])]).toEqual([0, 255, 255, 255, 0, 0, 255, 255, 255, 255]);
    });

    it('eases from one opacity to the other and returns pptxgenjs image data', () => {
        const data = gradientPng('0E1A3A', 0.96, 0, 'x', 5);
        expect(data.startsWith('image/png;base64,')).toBe(true);
        const [, idat] = chunks(Buffer.from(data.split(',')[1], 'base64'));
        const alphas = [...inflateSync(idat[1])].filter((_, index) => index % 4 === 0 && index > 0);
        expect(alphas).toEqual([245, 207, 122, 38, 0]);
        // Ижил хүсэлт ижил мөр (нэг зураг файлд нэг удаа).
        expect(gradientPng('0E1A3A', 0.96, 0, 'x', 5)).toBe(data);
    });

    it('paints soft glow spots on a transparent canvas for the dark look', () => {
        const data = glowPng([{ x: 0.25, y: 0.5, r: 0.3, hex: '2D5FDD', alpha: 0.5 }], 8, 4);
        const [ihdr, idat] = chunks(Buffer.from(data.split(',')[1], 'base64'));
        expect([ihdr[1].readUInt32BE(0), ihdr[1].readUInt32BE(4)]).toEqual([8, 4]);
        const raw = [...inflateSync(idat[1])];
        expect(raw).toHaveLength(4 * (1 + 8 * 4));
        const pixel = (x: number, y: number) => raw.slice(y * 33 + 1 + x * 4, y * 33 + 5 + x * 4);
        // Толбын төвд хөх, хагас тунгалаг; холын буланд бүрэн тунгалаг.
        const centre = pixel(1, 1);
        expect(centre.slice(0, 3)).toEqual([0x2d, 0x5f, 0xdd]);
        expect(centre[3]).toBeGreaterThan(80);
        expect(pixel(7, 0)[3]).toBe(0);
    });
});
