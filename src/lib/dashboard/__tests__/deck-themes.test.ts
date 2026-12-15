// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deckThemeFor, deckThemeUrl } from '../deck-themes';

describe('deck image sets', () => {
    it('matches Elysium by project or display name, nothing else', () => {
        expect(deckThemeFor('Elysium Residence')?.key).toBe('elysium');
        expect(deckThemeFor('Төсөл', 'ЭЛИЗИУМ')?.key).toBe('elysium');
        expect(deckThemeFor('Mandala Garden', null, undefined)).toBeNull();
        expect(deckThemeFor()).toBeNull();
    });

    it('every listed file is a JPEG in public/report-backgrounds, small enough for a deck', () => {
        const theme = deckThemeFor('Elysium Residence')!;
        // Хэсгийн дугаар 0–7 (`sectionBackground`) бүрд өөр зураг.
        expect(theme.content).toHaveLength(8);
        expect(new Set(theme.content).size).toBe(8);
        for (const file of [theme.cover, theme.closing, ...theme.content]) {
            const url = deckThemeUrl(theme, file);
            expect(url).toBe(`/report-backgrounds/elysium/${file}`);
            const path = join(process.cwd(), 'public', url);
            expect(existsSync(path), url).toBe(true);
            const bytes = readFileSync(path);
            expect([...bytes.subarray(0, 3)], url).toEqual([0xff, 0xd8, 0xff]);
            expect(bytes.length, url).toBeLessThan(400_000);
        }
        // «glass» загварын 3D зураг: тунгалаг дэвсгэртэй PNG (ed3d-ийн 3D загвараас).
        for (const file of [theme.hero3d!.cover, theme.hero3d!.closing]) {
            const bytes = readFileSync(join(process.cwd(), 'public', deckThemeUrl(theme, file)));
            expect([...bytes.subarray(0, 4)], file).toEqual([0x89, 0x50, 0x4e, 0x47]);
            expect(bytes.length, file).toBeLessThan(400_000);
        }
    });
});
