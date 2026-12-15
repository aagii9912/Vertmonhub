import { NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase';
import { softDeleteCustomer } from '@/lib/services/CustomerOps';
import { withRoute } from '@/lib/api/route';
import { requireModule, resolvePermissions } from '@/lib/auth/require-permission';
import { hasFinanceAccess } from '@/lib/finance/access';
import { getAccessibleShopIds, getUserId } from '@/lib/auth/supabase-auth';
import { loadBuyerBalances, loadBuyerData } from '@/lib/customers/buyers-load';
import { withBuyerBalances, type Buyer } from '@/lib/customers/buyers';

// Get single customer with full details
export const GET = withRoute<{ id: string }>({ module: 'customers' }, async ({ shop: authShop, params }) => {
    const { id } = await params;
    const supabase = supabaseAdmin();

    // Get customer
    const { data: customer, error } = await supabase
        .from('customers')
        .select('*')
        .eq('id', id)
        .eq('shop_id', authShop.id)
        .is('deleted_at', null)
        .single();

    if (error || !customer) {
        return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
    }

    // Get recent chat history
    const { data: chatHistory } = await supabase
        .from('chat_history')
        .select('message, response, created_at')
        .eq('customer_id', id)
        .order('created_at', { ascending: false })
        .limit(10);

    // Get service logs (requests / complaints / letters) for this customer
    const { data: serviceLogs } = await supabase
        .from('service_logs')
        .select('id, type, subject, description, status, priority, created_at, resolved_at')
        .eq('customer_id', id)
        .eq('shop_id', authShop.id)
        .order('created_at', { ascending: false })
        .limit(50);

    // «Худалдан авалт»: энэ харилцагчтай тулсан худалдан авагч (РД / утас / нэрээр) — гэрээ харах эрхтэй хүнд л.
    let purchases: { buyer: Buyer; by: string } | null = null;
    if (!(await requireModule('contracts'))) {
        const userId = await getUserId();
        const accessible = userId ? await getAccessibleShopIds(userId) : new Set<string>();
        accessible.add(authShop.id);
        const data = await loadBuyerData(supabase, [...accessible]);
        const link = data.links.find(item => item.customerId === id);
        const buyer = link ? data.buyers.find(item => item.key === link.buyerKey) : undefined;
        if (link && buyer) {
            // Үлдэгдэл: тулгалтад тэр төслүүдийн бүх гэрээ хэрэгтэй тул зөвхөн энэ хүний гэрээтэй төслүүдийг уншина.
            const shopIds = new Set(buyer.contracts.map(contract => contract.shopId));
            const balances = await loadBuyerBalances(supabase, data.rows.filter(row => shopIds.has(row.shop_id)), { withCash: hasFinanceAccess(await resolvePermissions()) });
            purchases = { buyer: withBuyerBalances([buyer], balances)[0], by: link.by };
        }
    }

    return NextResponse.json({
        customer: {
            ...customer,
            purchases,
            chat_history: chatHistory || [],
            service_logs: serviceLogs || [],
        }
    });
});

/** Харилцагчийг жагсаалтаас хасна (сэргээх боломжтой; чатны түүх хадгалагдана). */
export const DELETE = withRoute<{ id: string }>({ module: 'customers', access: 'delete', error: 'Харилцагчийг устгаж чадсангүй' }, async ({ shop: authShop, params }) => {
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'Харилцагчийн ID буруу байна' }, { status: 400 });
    const result = await softDeleteCustomer(supabaseAdmin(), authShop.id, id);
    if ('error' in result) {
        return NextResponse.json({ error: result.status === 404 ? result.error : 'Харилцагчийг устгаж чадсангүй' }, { status: result.status });
    }
    return NextResponse.json({ success: true });
});
