import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoute } from '@/lib/api/route';
import { requireModule, resolvePermissions } from '@/lib/auth/require-permission';
import { hasFinanceAccess } from '@/lib/finance/access';
import { getAccessibleShopIds, getUserId } from '@/lib/auth/supabase-auth';
import { supabaseAdmin } from '@/lib/supabase';
import { buildBuyers, filterBuyers, summarizeBuyers, withBuyerBalances, type BuyerCustomerLink } from '@/lib/customers/buyers';
import { loadBuyerBalances, loadBuyerData } from '@/lib/customers/buyers-load';
import { createBuyerProfiles } from '@/lib/customers/buyer-profiles';

/**
 * GET /api/dashboard/customers/buyers — «Худалдан авагч»: гэрээнээс бүрдэх профайл (`lib/customers/buyers.ts`), уншихаас
 * өөр юу ч хийхгүй. Гэрээний мэдээлэл агуулах тул `customers` ба `contracts` хоёр модуль хоёулаа хэрэгтэй.
 * Нэг хүн хэд хэдэн төсөлд авсан байж болох тул хэрэглэгчийн хандах эрхтэй БҮХ төслийн гэрээг нэгтгэнэ
 * (эзэмшил ∪ гишүүнчлэл — AI `in_project`-ийн дүрэм); `?project=<shopId>` тухайн төсөлд гэрээтэй хүмүүсээр шүүнэ.
 */
export const GET = withRoute({ module: 'customers', error: 'Худалдан авагчдын мэдээлэл татахад алдаа гарлаа' }, async ({ request, shop }) => {
    const denied = await requireModule('contracts');
    if (denied) return denied;

    const userId = await getUserId();
    const accessible = userId ? await getAccessibleShopIds(userId) : new Set<string>();
    accessible.add(shop.id);
    const shopIds = [...accessible];

    const sp = request.nextUrl.searchParams;
    const project = sp.get('project');
    if (project && !accessible.has(project)) return NextResponse.json({ error: 'Энэ төсөлд хандах эрхгүй байна' }, { status: 403 });

    const db = supabaseAdmin();
    const [data, shops, permissions] = await Promise.all([
        loadBuyerData(db, shopIds),
        db.from('shops').select('id, name').in('id', shopIds),
        resolvePermissions(),
    ]);
    if (shops.error) throw new Error(shops.error.message);
    const { rows, unidentified } = data;
    // Үлдэгдэл: HUB-ийн төлсөн дүнгийн огнооны байдлаар; D-ээс хойших касс тайлангийн орлого зөвхөн санхүүгийн эрхтэйд.
    const finance = hasFinanceAccess(permissions);
    const balances = await loadBuyerBalances(db, rows, { withCash: finance });

    // CRM харилцагчийн холбоос (РД / утас / нэрээр) — худалдан авагч бүрт.
    const linksByBuyer = new Map<string, BuyerCustomerLink[]>();
    for (const link of data.links) linksByBuyer.set(link.buyerKey, [...(linksByBuyer.get(link.buyerKey) ?? []), link]);
    const buyers = withBuyerBalances(data.buyers, balances).map(buyer => ({ ...buyer, customers: linksByBuyer.get(buyer.key) ?? [] }));
    const inProject = filterBuyers(buyers, { shopId: project });
    // Тоон үзүүлэлт хайлтаас үл хамаарна. Төслөөр шүүсэн үед тоо, үл хөдлөх нь зөвхөн тэр төслийн гэрээнээс;
    // «олон төсөлд авсан» нь тэдгээр хүмүүсийн бүх төслийн гэрээнээс.
    const scoped = project ? buildBuyers(rows.filter(row => row.shop_id === project)) : { buyers, unidentified };
    const summary = {
        ...summarizeBuyers(scoped.buyers, scoped.unidentified),
        multiProject: summarizeBuyers(inProject, 0).multiProject,
    };
    return NextResponse.json({
        buyers: filterBuyers(inProject, { search: sp.get('search') }),
        summary,
        currentProject: shop.id,
        finance,
        registrationAvailable: data.registrationAvailable,
        projects: (shops.data ?? []).map(row => ({ id: row.id as string, name: (row.name as string | null) ?? '' }))
            .sort((a, b) => Number(b.id === shop.id) - Number(a.id === shop.id) || a.name.localeCompare(b.name, 'mn')),
    });
});

const ProfileSchema = z.object({ key: z.string().min(1).max(400).optional() }).strict();

/**
 * POST — худалдан авагчид CRM харилцагчийн профайл үүсгэнэ (`buyer-profiles.ts`): `key` өгвөл тэр нэг хүнд, өгөхгүй бол
 * энэ төслийн РД-тэй, профайлгүй бүх худалдан авагчид. `customers` бичих + `contracts` унших эрх.
 */
export const POST = withRoute({ module: 'customers', access: 'write', error: 'Профайл үүсгэж чадсангүй' }, async ({ request, shop }) => {
    const denied = await requireModule('contracts');
    if (denied) return denied;
    const parsed = ProfileSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: 'Хүсэлт буруу байна' }, { status: 400 });

    const db = supabaseAdmin();
    // Профайл зөвхөн идэвхтэй төсөлд үүснэ: тулгалт ч энэ төслийн гэрээ, харилцагчаар.
    const result = await createBuyerProfiles(db, shop.id, await loadBuyerData(db, [shop.id]), { key: parsed.data.key, actorId: await getUserId() });
    if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
});
