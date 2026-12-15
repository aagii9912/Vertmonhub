/**
 * Нэг өнгийн тунгалаг градиент PNG (цэвэр функц, хөтөч ба node): pptxgenjs градиент дүүргэлтгүй тул зураг дээрх бүрхүүлийг
 * (нүүрний зүүн тал, гарчгийн зурвас) 1 пикселийн өндөр / өргөнтэй RGBA зургаар тавьж сунгана — үзүүлэгч нь зөөлөн шилжүүлнэ
 * (нарийн тэгш өнцөгтүүдээр шатлахад завсрын зураас гардаг).
 * Шахалтгүй (deflate «stored» блок) PNG: хэдхэн зуун байт.
 */
function crc32(bytes: readonly number[]): number {
    let crc = ~0;
    for (const byte of bytes) {
        let c = (crc ^ byte) & 0xff;
        for (let bit = 0; bit < 8; bit++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
        crc = (crc >>> 8) ^ c;
    }
    return ~crc >>> 0;
}

function adler32(bytes: readonly number[]): number {
    let a = 1;
    let b = 0;
    for (const byte of bytes) { a = (a + byte) % 65521; b = (b + a) % 65521; }
    return ((b << 16) | a) >>> 0;
}

const be32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
const chunk = (type: string, data: readonly number[]) => {
    const body = [...[...type].map(char => char.charCodeAt(0)), ...data];
    return [...be32(data.length), ...body, ...be32(crc32(body))];
};

/** `alphas` (0–1) дарааллаар: `axis` 'x' = зүүнээс баруун (N×1 px), 'y' = дээрээс доош (1×N px). Буцаах: PNG байтууд. */
export function gradientPngBytes(hex: string, alphas: readonly number[], axis: 'x' | 'y' = 'x'): number[] {
    const rgb = [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
    const pixel = (alpha: number) => [...rgb, Math.round(Math.min(1, Math.max(0, alpha)) * 255)];
    const width = axis === 'x' ? alphas.length : 1;
    const height = axis === 'x' ? 1 : alphas.length;
    // Мөр бүр: шүүлтүүрийн байт 0 + RGBA.
    const raw = axis === 'x' ? [0, ...alphas.flatMap(pixel)] : alphas.flatMap(alpha => [0, ...pixel(alpha)]);
    const zlib = [0x78, 0x01, 0x01, raw.length & 0xff, raw.length >>> 8, ~raw.length & 0xff, (~raw.length >>> 8) & 0xff, ...raw, ...be32(adler32(raw))];
    return [
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        ...chunk('IHDR', [...be32(width), ...be32(height), 8, 6, 0, 0, 0]),
        ...chunk('IDAT', zlib),
        ...chunk('IEND', []),
    ];
}

/** RGBA пикселүүдээс (мөр мөрөөр, `width × height × 4` байт) PNG. Шахалтгүй нэг блок → 65,535 байтаас бага өгөгдөл. */
export function rgbaPngBytes(width: number, height: number, rgba: readonly number[]): number[] {
    const raw: number[] = [];
    for (let row = 0; row < height; row++) raw.push(0, ...rgba.slice(row * width * 4, (row + 1) * width * 4));
    if (raw.length > 0xffff) throw new Error('rgbaPngBytes: зураг хэт том');
    const zlib = [0x78, 0x01, 0x01, raw.length & 0xff, raw.length >>> 8, ~raw.length & 0xff, (~raw.length >>> 8) & 0xff, ...raw, ...be32(adler32(raw))];
    return [
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        ...chunk('IHDR', [...be32(width), ...be32(height), 8, 6, 0, 0, 0]),
        ...chunk('IDAT', zlib),
        ...chunk('IEND', []),
    ];
}

const base64 = (bytes: readonly number[]) => btoa(bytes.map(byte => String.fromCharCode(byte)).join(''));
const cache = new Map<string, string>();

/** Гэрлийн толбо: төв (`x`, `y` = слайдын хувь 0–1), радиус (өргөний хувь), өнгө, төвийн тунгалаг бус байдал. */
export interface GlowSpot { x: number; y: number; r: number; hex: string; alpha: number }

/**
 * Бараан слайдын «гэрэлтэлт» (reference-ийн ногоон туяа шиг): тунгалаг дэвсгэр дээр хэд хэдэн зөөлөн толбо. Жижиг
 * (96×54 px) зургийг слайдад сунгана — үзүүлэгч зөөлрүүлнэ. Толбо давхцвал «over» дүрмээр нийлнэ.
 */
export function glowPng(spots: readonly GlowSpot[], width = 96, height = 54): string {
    const key = `glow|${width}x${height}|${spots.map(spot => `${spot.x},${spot.y},${spot.r},${spot.hex},${spot.alpha}`).join(';')}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const rgba: number[] = [];
    for (let py = 0; py < height; py++) {
        for (let px = 0; px < width; px++) {
            let [r, g, b, a] = [0, 0, 0, 0];
            for (const spot of spots) {
                const dx = (px + 0.5) / width - spot.x;
                const dy = ((py + 0.5) / height - spot.y) * height / width;
                const t = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / spot.r);
                const alpha = spot.alpha * t * t * (3 - 2 * t);
                if (alpha <= 0) continue;
                const rgb = [0, 2, 4].map(offset => parseInt(spot.hex.slice(offset, offset + 2), 16));
                const out = alpha + a * (1 - alpha);
                r = (rgb[0] * alpha + r * a * (1 - alpha)) / out;
                g = (rgb[1] * alpha + g * a * (1 - alpha)) / out;
                b = (rgb[2] * alpha + b * a * (1 - alpha)) / out;
                a = out;
            }
            rgba.push(Math.round(r), Math.round(g), Math.round(b), Math.round(a * 255));
        }
    }
    const data = `image/png;base64,${base64(rgbaPngBytes(width, height, rgba))}`;
    cache.set(key, data);
    return data;
}

/**
 * pptxgenjs-ийн `data` (`image/png;base64,…`): `from` → `to` тунгалаг бус байдал (0–1), зөөлөн (smoothstep) шилжилттэй.
 */
export function gradientPng(hex: string, from: number, to: number, axis: 'x' | 'y' = 'x', steps = 256): string {
    const key = `${hex}|${from}|${to}|${axis}|${steps}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const alphas = Array.from({ length: steps }, (_, index) => {
        const t = index / (steps - 1);
        return from + (to - from) * t * t * (3 - 2 * t);
    });
    const data = `image/png;base64,${base64(gradientPngBytes(hex, alphas, axis))}`;
    cache.set(key, data);
    return data;
}
