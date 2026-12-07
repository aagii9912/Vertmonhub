import { NextResponse } from 'next/server';
import { withRoute } from '@/lib/api/route';
import { requireModule } from '@/lib/auth/require-permission';
import { getAccessibleShopIds, getUserId } from '@/lib/auth/supabase-auth';
import { supabaseAdmin } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/utils/pagination';
import { BUYER_CONTRACT_COLUMNS, buildBuyers, filterBuyers, summarizeBuyers, type BuyerContractRow } from '@/lib/customers/buyers';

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
    const [rows, shops] = await Promise.all([
        fetchAllRows<BuyerContractRow>((from, to) => db.from('property_contracts')
            .select(BUYER_CONTRACT_COLUMNS)
            .in('shop_id', shopIds)
            .is('deleted_at', null)
            .order('id')
            .range(from, to) as unknown as PromiseLike<{ data: BuyerContractRow[] | null; error: { message: string } | null }>),
        db.from('shops').select('id, name').in('id', shopIds),
    ]);
    if (shops.error) throw new Error(shops.error.message);

    const { buyers, unidentified } = buildBuyers(rows);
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
        projects: (shops.data ?? []).map(row => ({ id: row.id as string, name: (row.name as string | null) ?? '' }))
            .sort((a, b) => Number(b.id === shop.id) - Number(a.id === shop.id) || a.name.localeCompare(b.name, 'mn')),
    });
});
