import { NextResponse } from 'next/server';
import { withRoute } from '@/lib/api/route';
import { resolvePermissions } from '@/lib/auth/require-permission';
import { supabaseAdmin } from '@/lib/supabase';
import { hasFinanceAccess } from '@/lib/finance/access';
import { loadContractBalance } from '@/lib/contracts/balance-load';

/**
 * GET /api/dashboard/contracts/[id]/balance — гэрээний үлдэгдэл (`lib/contracts/balance.ts`): гэрээний дүн − HUB файлын
 * «Бэлэн төлөлт» + «Бартер» (файлын огноо D) − D-ээс хойш «Касс, харилцахын тайлан»-д энэ гэрээнд тулгагдсан орлого.
 * Юу ч бичихгүй. Касс тайлангийн хэсэг зөвхөн санхүүгийн эрхтэйд (`hasFinanceAccess`); бусдад D-ийн байдлаар.
 * `balance: null` = гэрээ амьд биш (цуцалсан, «Тоот шилжсэн»).
 */
export const GET = withRoute<{ id: string }>({ module: 'contracts', error: 'Гэрээний үлдэгдлийг тооцож чадсангүй' }, async ({ shop, params }) => {
    const { id } = await params;
    const db = supabaseAdmin();
    const { data, error } = await db.from('property_contracts').select('id').eq('id', id).eq('shop_id', shop.id).is('deleted_at', null).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return NextResponse.json({ error: 'Гэрээ олдсонгүй' }, { status: 404 });
    const finance = hasFinanceAccess(await resolvePermissions());
    return NextResponse.json({ balance: await loadContractBalance(db, shop.id, id, { withCash: finance }), finance });
});
