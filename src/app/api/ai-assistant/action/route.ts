import { NextResponse } from 'next/server';
import { executeDataTool } from '@/lib/ai/data-assistant';
import { resolveSalesManagerName } from '@/lib/ai/data-assistant/functions';
import { isMutatingTool } from '@/lib/ai/tool-catalog';
import { supabaseAdmin } from '@/lib/supabase';
import { safeErrorResponse } from '@/lib/utils/safe-error';
import { resolveApiUser } from '@/lib/auth/resolve-user';
import { fetchRolePermissions } from '@/lib/rbac';

export const maxDuration = 30;

/**
 * AI Orchestrator — баталгаажуулсан үйлдлийг ГҮЙЦЭТГЭХ endpoint.
 *
 * Orchestrator mutating tool-уудыг шууд гүйцэтгэхгүй, preview буцаадаг. Хэрэглэгч
 * UI дээр "Зөвшөөрөх" дарахад энэ endpoint руу tool+args ирж, server дээр RBAC-г
 * ДАХИН шалгаад (canWrite/canDelete/super_admin), confirm=true-ээр бодит үйлдлийг хийнэ.
 */
export async function POST(req: Request) {
    try {
        const resolvedUser = await resolveApiUser();
        if (!resolvedUser) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const adminDb = supabaseAdmin();

        // Дүр тодорхойлох — ганц эх сурвалж user_roles (`admins` хүснэгт prod-д байхгүй)
        const { data: roleRow, error: roleError } = await adminDb
            .from('user_roles').select('role').eq('user_id', resolvedUser.id).maybeSingle();
        if (roleError) throw roleError;
        const roleName = roleRow?.role || 'viewer';
        const permissions = await fetchRolePermissions(roleName, adminDb, true);

        if (!permissions.modules.includes('ai-assistant')) {
            return NextResponse.json({ error: 'AI Orchestrator ашиглах эрх танд алга' }, { status: 403 });
        }

        const { shopId, tool, args, conversationId } = await req.json();
        if (typeof tool !== 'string' || !isMutatingTool(tool)) {
            return NextResponse.json({ error: 'Буруу эсвэл зөвшөөрөгдөөгүй үйлдэл' }, { status: 400 });
        }

        // Shop scoping
        const [{ data: ownedRows }, { data: memberRows }] = await Promise.all([
            adminDb.from('shops').select('id').eq('user_id', resolvedUser.id),
            adminDb.from('shop_members').select('shop_id').eq('user_id', resolvedUser.id),
        ]);
        const accessibleShopIds = new Set<string>([
            ...(ownedRows || []).map(r => r.id),
            ...(memberRows || []).map(r => r.shop_id),
        ]);
        if (shopId && !accessibleShopIds.has(shopId)) {
            return NextResponse.json({ error: 'Энэ shop-ийн мэдээлэлд хандах эрхгүй' }, { status: 403 });
        }
        const effectiveShopId = shopId || [...accessibleShopIds][0];
        if (!effectiveShopId) {
            return NextResponse.json({ error: 'Холбогдсон shop олдсонгүй' }, { status: 403 });
        }

        const perms = {
            canWrite: permissions.canWrite,
            canDelete: permissions.canDelete,
            role: roleName,
            modules: permissions.modules,
            levels: permissions.levels,
            dataScope: permissions.dataScope ?? null,
        };

        // RBAC-г executeDataTool дотор дахин шалгана. confirm=true → бодит үйлдэл.
        const userName = await resolveSalesManagerName(resolvedUser.id, resolvedUser.email, effectiveShopId);
        const result = await executeDataTool(tool, args || {}, effectiveShopId, perms, resolvedUser.id, true, userName);

        const ok = !(result && result.error);
        const message = ok
            ? (result.message || 'Үйлдэл амжилттай гүйцэтгэгдлээ.')
            : (result.error || 'Үйлдэл амжилтгүй боллоо.');

        // Гүйцэтгэлийн үр дүнг харилцан ярианд тэмдэглэнэ (best-effort).
        // Зөвхөн ӨӨРИЙН (user_id) + энэ shop-ийн харилцан яриа руу — өмнө нь дурын
        // conversation_id-д бичих боломжтой байв (review M18).
        if (conversationId && typeof conversationId === 'string') {
            try {
                const { data: conv } = await adminDb
                    .from('ai_conversations')
                    .select('id')
                    .eq('id', conversationId)
                    .eq('user_id', resolvedUser.id)
                    .eq('shop_id', effectiveShopId)
                    .maybeSingle();
                if (!conv) throw new Error('conversation not owned by user');
                // Түр нууц үг (invite_user) чат түүхэнд үлдэхгүй
                const persisted = message.replace(/(Түр нууц үг:\*\*\s*)`[^`]+`/g, '$1(нуусан)');
                await adminDb.from('ai_messages').insert({
                    conversation_id: conversationId,
                    role: 'assistant',
                    content: ok ? `✅ ${persisted}` : `⚠️ ${persisted}`,
                });
                await adminDb.from('ai_conversations')
                    .update({ updated_at: new Date().toISOString() })
                    .eq('id', conversationId);
            } catch (e) {
                console.warn('Action message persist failed:', e);
            }
        }

        return NextResponse.json({ success: ok, message, result });
    } catch (error) {
        return safeErrorResponse(error, 'Үйлдэл гүйцэтгэхэд алдаа гарлаа');
    }
}
