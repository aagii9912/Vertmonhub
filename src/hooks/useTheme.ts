'use client';

import { useCallback, useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light';

/**
 * layout.tsx-ийн эхний script энэ түлхүүрийг уншиж, будахаас өмнө data-theme тавина.
 * Дизайн 2.0-т шинэ түлхүүр: өмнөх «Шөнө» загварын хадгалсан сонголт мөрдөгдөхгүй, хүн бүр цайвараар эхэлнэ.
 */
const STORAGE_KEY = 'vh-theme-2';

function readTheme(): Theme {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function subscribe(onChange: () => void): () => void {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
}

/**
 * Тема: цайвар нь үндсэн, бараан нь хэрэглэгчийн сонголт.
 * Сонголт localStorage-д хадгалагдаж, дараагийн ачааллын эхний будалтад үйлчилнэ.
 */
export function useTheme() {
    const theme = useSyncExternalStore<Theme>(subscribe, readTheme, () => 'light');

    const setTheme = useCallback((next: Theme) => {
        document.documentElement.setAttribute('data-theme', next);
        try {
            localStorage.setItem(STORAGE_KEY, next);
        } catch {
            // Private mode: the choice lasts for this page only.
        }
    }, []);

    const toggle = useCallback(() => setTheme(readTheme() === 'dark' ? 'light' : 'dark'), [setTheme]);

    return { theme, setTheme, toggle };
}
