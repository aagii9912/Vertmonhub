import { workPlanMonth, type WorkPlanData } from '@/lib/sales/work-plan';
import type PptxGenJS from 'pptxgenjs';
import { dashboardFetch, dashboardJson } from '@/lib/api/dashboardFetch';
import type { BudgetOverview, BudgetSpendMonth } from '@/lib/marketing/budget';
import type { MarketingConnections } from '@/lib/marketing/connections';
import type { ChannelReportMatches } from '@/lib/marketing/channel-reports-load';
import type { SocialWeekResponse } from '@/lib/marketing/social-week';
import type { MarketingPerformance } from '@/lib/marketing/performance';
import type { OperationsReport } from './operations-report';
import type { WeeklySalesReport } from './weekly-sales';
import type { WeeklyContentPlan, WeeklyUpdate } from './weekly-review';
import { reportMediaUrl, type WeeklySlide } from './weekly-slides';
import { buildWeeklyDeck, singleBackground, weeklyDeckFileName, type DeckBackgrounds, type DeckImage, type DeckLook, type MarketingDeckSource, type WeeklyDeckKind } from './weekly-deck';
import { deckThemeFor, deckThemeUrl } from './deck-themes';
import { buildTeamDeck, type TeamDeckSource, type TeamPlanReport } from './team-deck';
import type { SalesActivityReport } from './sales-activity';
import type { MeetingDetailsReport } from './meeting-details';
import type { NegotiationsReport } from './negotiations';
import { brandingImageUrl, type ReportBranding, type ReportBrandingResponse } from './report-branding';
import { finalizeDeck } from './deck-package';
import { reportMonthDay } from './report-range';

/**
 * Хөтөч дээр Лхагвагийн тайланг .pptx болгож татна — борлуулалт, маркетинг тусдаа файл.
 * Хуудасны ачаалсан (эрхээр шүүгдсэн) тайлангууд дээр борлуулалтад сарын төлөвлөгөө,
 * маркетингад төсөв, сувгийн экспорт, контентын зургийг нэмж уншина.
 * pptxgenjs-ийг зөвхөн товч дарахад ачаална (хуудасны bundle-д орохгүй).
 */
export interface WeeklyDeckExportInput {
    kind: WeeklyDeckKind;
    projectName: string;
    meetingDate: string;
    range: { from: string; to: string };
    previousRange: { from: string; to: string };
    discussion: { title: string; detail: string; part?: WeeklyDeckKind }[];
    notices: string[];
    sales?: OperationsReport;
    previousSales?: OperationsReport;
    weeklySales?: WeeklySalesReport;
    marketing?: MarketingPerformance;
    updates?: WeeklyUpdate[];
    contentPlan?: WeeklyContentPlan;
    slides: WeeklySlide[];
    canReports: boolean;
    canMarketing: boolean;
    /** Загвар: «band» (анхдагч) эсвэл «glass» (бараан, 3D зурагтай). */
    look?: DeckLook;
}

/** `spendStatus` = сар бүрийн бүртгэлтэй эсэх, ханшгүй Meta зардал эх валютаар (₮-д ороогүй). */
type BudgetResponse = { year: number; available: boolean; overview?: BudgetOverview; spendStatus?: BudgetSpendMonth[] };

function monthBounds(day: string) {
    const [year, month] = day.split('-').map(Number);
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const key = `${year}-${String(month).padStart(2, '0')}`;
    return { from: `${key}-01`, to: `${key}-${String(last).padStart(2, '0')}` };
}

function readDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error('Зургийг уншиж чадсангүй'));
        reader.readAsDataURL(blob);
    });
}

async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
    if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(blob);
        const size = { width: bitmap.width, height: bitmap.height };
        bitmap.close();
        return size;
    }
    const url = URL.createObjectURL(blob);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        return { width: image.naturalWidth, height: image.naturalHeight };
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** Слайдын зургийг (дөрвөөр зэрэг) татаж base64 болгоно. Ачаалж чадаагүйг алгасна. `toUrl` — зургийн хувийн хаяг. */
async function loadImages(paths: string[], toUrl: (path: string) => string = reportMediaUrl): Promise<{ images: Record<string, DeckImage>; failed: number }> {
    const images: Record<string, DeckImage> = {};
    let failed = 0;
    const queue = [...new Set(paths)];
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let path = queue.shift(); path; path = queue.shift()) {
            try {
                const response = await dashboardFetch(toUrl(path));
                if (!response.ok) throw new Error(String(response.status));
                const blob = await response.blob();
                const [dataUrl, size] = await Promise.all([readDataUrl(blob), imageSize(blob)]);
                images[path] = { data: dataUrl.replace(/^data:/, ''), ...size };
            } catch {
                failed++;
            }
        }
    }));
    return { images, failed };
}

type Settled<T> = { data: T; error: null } | { data: null; error: string };
const settle = <T>(promise: Promise<T>): Promise<Settled<T>> => promise.then(
    data => ({ data, error: null }),
    (error: unknown) => ({ data: null, error: error instanceof Error && error.message ? error.message : 'тодорхойгүй алдаа' }),
);

const stamp = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ulaanbaatar', dateStyle: 'short', timeStyle: 'short' }).format(new Date()).replaceAll('-', '.');

/**
 * Борлуулалт эсвэл маркетингийн илтгэл. Маркетингийн эх сурвалж (төсөв, сувгийн тайлан, Facebook хуудас, Instagram,
 * холболтын төлөв) бүтэлгүйтвэл тэр хэсгийн оронд «… ачаалж чадсангүй» слайд, `failedSources`-д тоологдоно (хуудас анхааруулна) —
 * хэсгийг чимээгүй хасахгүй (албаны загварын `exportTeamDeck`-тэй ижил).
 */
export async function exportWeeklyDeck(input: WeeklyDeckExportInput): Promise<{ fileName: string; failedImages: number; failedSources: number }> {
    const reportMonth = reportMonthDay(input.range);
    const year = Number(reportMonth.slice(0, 4));
    const month = monthBounds(reportMonth);
    const marketing = input.kind === 'marketing' && input.canMarketing;
    const slides = input.slides.filter(slide => slide.part === input.kind);
    const contentImages = marketing && input.contentPlan
        ? input.contentPlan.week.items.filter(item => item.status === 'published' || item.status === 'ready').flatMap(item => item.image_paths) : [];
    const skipped = Promise.resolve<Settled<null>>({ data: null, error: null });
    const [budget, channels, social, connections, monthSales, media, branding, { default: PptxGenJS }] = await Promise.all([
        marketing ? settle(dashboardJson<BudgetResponse>(`/api/marketing/budget?year=${year}`)) : skipped,
        marketing ? settle(dashboardJson<{ latest: ChannelReportMatches }>(`/api/marketing/channel-reports?from=${input.range.from}&to=${input.range.to}`).then(response => response.latest)) : skipped,
        marketing ? settle(dashboardJson<SocialWeekResponse>(`/api/dashboard/marketing/social-week?meetingDate=${input.meetingDate}`)) : skipped,
        marketing ? settle(dashboardJson<{ connections: MarketingConnections }>('/api/dashboard/marketing/connections').then(response => response.connections)) : skipped,
        input.kind === 'sales' && input.canReports ? dashboardJson<OperationsReport>(`/api/dashboard/reports/operations?${new URLSearchParams(month)}`).catch(() => undefined) : undefined,
        loadImages([...slides.flatMap(slide => slide.image_paths), ...contentImages]),
        loadBranding(input.projectName, input.look, false),
        import('pptxgenjs'),
    ]);
    const failed: Partial<Record<MarketingDeckSource, string>> = {};
    if (budget.error) failed.budget = budget.error;
    if (channels.error) failed.channels = channels.error;
    if (social.error) failed.social = social.error;
    // Хуудасны хариу ирсэн ч Instagram-ийн хэсгийг уншиж чадаагүй (`instagramError`) — Instagram-ийн оронд тусдаа слайд.
    else if (social.data?.instagramError) failed.instagram = social.data.instagramError;
    if (connections.error) failed.connections = connections.error;
    const pres = new PptxGenJS();
    buildWeeklyDeck(pres, {
        kind: input.kind, contentPlan: input.contentPlan, projectName: input.projectName, meetingDate: input.meetingDate, range: input.range, previousRange: input.previousRange,
        generatedAt: stamp(), discussion: input.discussion, notices: input.notices,
        sales: input.sales, previousSales: input.previousSales, monthSales, weeklySales: input.weeklySales, marketing: input.marketing,
        // Төсвийн хүснэгт суулгаагүй (`available: false`) нь алдаа биш — төсвийн мөргүй.
        budget: budget.data?.available && budget.data.overview ? { year, month: Number(reportMonth.slice(5, 7)), overview: budget.data.overview, spendStatus: budget.data.spendStatus } : null,
        channels: channels.data, social: social.data?.week ?? null, instagram: social.data?.instagram ?? null, connections: connections.data, failed,
        slides, images: media.images, backgrounds: branding.backgrounds, look: input.look, updates: input.updates,
    });
    const fileName = weeklyDeckFileName(input.projectName, input.meetingDate, input.kind);
    await saveDeck(pres, fileName);
    return { fileName, failedImages: media.failed + branding.failed, failedSources: Object.keys(failed).length };
}

/** Үүсгэсэн илтгэлийг хөтөчөөр татуулна (графикийн Excel-ийг засаж, шахсан — `finalizeDeck`). */
async function saveDeck(pres: PptxGenJS, fileName: string) {
    const blob = await finalizeDeck(await pres.write({ outputType: 'arraybuffer' }) as ArrayBuffer);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Борлуулалтын албаны загварын илтгэлийн оролт: хуудасны долоо хоногийн тайлан (сарын гэрээ, давхрын зураглал), слайд. */
export interface TeamDeckExportInput {
    projectName: string;
    meetingDate: string;
    /** Тайлант хугацаа: хурлын Лхагва–Мягмар эсвэл хуудсан дээр сонгосон (`resolveReportRange`). */
    range: { from: string; to: string };
    weeklySales?: WeeklySalesReport;
    /** Хуудсанд долоо хоногийн тайланг ачаалж чадаагүй шалтгаан (слайдын тэмдэглэлд). */
    weeklySalesError?: string | null;
    slides: WeeklySlide[];
    /** Загвар: «band» (анхдагч) эсвэл «glass» (бараан, 3D зурагтай). */
    look?: DeckLook;
}


/**
 * Слайдын дэвсгэр зургууд: төслийн зургийн багц (`deck-themes.ts`, нийтийн статик файл) байвал хэсэг бүрд өөр зураг —
 * брэндэд нүүрний зураг оруулсан бол нүүрт тэр нь; багцгүй төсөлд брэндийн нүүрний зураг бүх слайдад. Ачаалж чадаагүй
 * зураг `failed`-д тоологдоно; багцаас юу ч ирээгүй бол нүүрний зургаар (эсвэл зураггүй).
 */
async function loadBackgrounds(names: (string | null | undefined)[], cover: DeckImage | null, look: DeckLook = 'band'): Promise<{ backgrounds: DeckBackgrounds | null; failed: number }> {
    const theme = deckThemeFor(...names);
    if (!theme) return { backgrounds: singleBackground(cover), failed: 0 };
    const url = (file: string) => deckThemeUrl(theme, file);
    // «glass»: гэрэл зураг хэрэггүй — 3D зураг л (байхгүй бол нүүрний зураг дугуй хүрээнд, `singleBackground`).
    if (look === 'glass') {
        if (!theme.hero3d) return { backgrounds: singleBackground(cover), failed: 0 };
        const media = await loadImages([theme.hero3d.cover, theme.hero3d.closing].map(url), path => path);
        const hero = { cover: media.images[url(theme.hero3d.cover)] ?? null, closing: media.images[url(theme.hero3d.closing)] ?? null };
        return { backgrounds: { cover, closing: cover, content: [], hero }, failed: media.failed };
    }
    const media = await loadImages([...(cover ? [] : [theme.cover]), theme.closing, ...theme.content].map(url), path => path);
    const content = theme.content.map(file => media.images[url(file)]).filter((image): image is DeckImage => !!image);
    const front = cover ?? media.images[url(theme.cover)] ?? null;
    const closing = media.images[url(theme.closing)] ?? front;
    const fallback = front ?? closing;
    return { backgrounds: fallback ? { cover: front, closing, content: content.length ? content : [fallback] } : null, failed: media.failed };
}

/**
 * Илтгэлийн брэнд (нэр, хөл бичвэр, нүүрний зураг, лого) ба слайдын дэвсгэр зургууд. 403/404, хүснэгт алга
 * (`available: false`) эсвэл бусад алдаа — брэндгүй (анхдагч загвар), илтгэлийг унагаахгүй. Зураг ачаалж чадаагүй бол
 * тэр зураггүй. `withLogo: false` — зөвхөн дэвсгэр зураг хэрэглэдэг илтгэл (борлуулалт, маркетинг) логог татахгүй.
 */
async function loadBranding(projectName: string, look: DeckLook = 'band', withLogo = true): Promise<{ branding: ReportBranding | null; backgrounds: DeckBackgrounds | null; logo: DeckImage | null; failed: number }> {
    // Брэнд заавал биш: алдааг нүүрний тэмдэглэл («брэнд тохируулаагүй эсвэл уншиж чадаагүй») л илэрхийлнэ.
    const response = await dashboardJson<ReportBrandingResponse>('/api/dashboard/report-branding').catch(() => null);
    const branding = response?.available ? response.branding : null;
    const paths = [branding?.coverImagePath, withLogo ? branding?.logoPath : null].filter((path): path is string => !!path);
    const media = paths.length ? await loadImages(paths, path => brandingImageUrl(path) ?? '') : { images: {}, failed: 0 };
    const cover = branding?.coverImagePath ? media.images[branding.coverImagePath] ?? null : null;
    const { backgrounds, failed } = await loadBackgrounds([projectName, branding?.displayName], cover, look);
    return {
        branding, backgrounds,
        logo: withLogo && branding?.logoPath ? media.images[branding.logoPath] ?? null : null,
        failed: media.failed + failed,
    };
}

/**
 * «Борлуулалт (албаны загвар)» (W2): багийн гараар хийдэг 17 слайдын агуулга, дарааллаар (`buildTeamDeck`).
 * Эх сурвалжуудыг зэрэг уншина; аль нэг нь бүтэлгүйтвэл тэр слайд «мэдээлэл ачаалж чадсангүй», бусад нь хэвээр.
 * Мөнгөн урсгал зөвхөн санхүүгийн эрхтэйд серверээс ирнэ (`cashHidden`).
 */
export async function exportTeamDeck(input: TeamDeckExportInput): Promise<{ fileName: string; failedImages: number; failedSources: number }> {
    // Сарын слайдууд (төлөвлөгөө, гүйцэтгэл, ажлын төлөвлөгөө) тайлант сарын өдрөөр (`reportMonthDay`).
    const monthDay = reportMonthDay(input.range);
    const year = monthDay.slice(0, 4);
    // Хурлын өдөр + сонгосон тайлант хугацаа (`report-range.ts`): тоон мэдээлэл, уулзалтын дэлгэрэнгүй тэр хугацаагаар.
    const period = new URLSearchParams({ meeting: input.meetingDate, from: input.range.from, to: input.range.to });
    const slides = input.slides.filter(slide => slide.part === 'sales');
    const [plan, activity, meetings, negotiations, workPlan, branding, media, { default: PptxGenJS }] = await Promise.all([
        settle(dashboardJson<TeamPlanReport>(`/api/dashboard/reports/plan-performance?year=${year}&through=${monthDay}&hubAsOf=${input.meetingDate}`)),
        settle(dashboardJson<SalesActivityReport>(`/api/dashboard/reports/sales-activity?${period}`)),
        settle(dashboardJson<MeetingDetailsReport>(`/api/dashboard/reports/meeting-details?${period}`)),
        settle(dashboardJson<NegotiationsReport>('/api/dashboard/reports/negotiations')),
        settle(dashboardJson<WorkPlanData>(`/api/dashboard/work-plan?month=${workPlanMonth(monthDay)}`)),
        loadBranding(input.projectName, input.look),
        loadImages(slides.flatMap(slide => slide.image_paths)),
        import('pptxgenjs'),
    ]);
    const failed: Partial<Record<TeamDeckSource, string>> = {};
    if (plan.error) failed.plan = plan.error;
    if (activity.error) failed.activity = activity.error;
    if (meetings.error) failed.meetings = meetings.error;
    if (negotiations.error) failed.negotiations = negotiations.error;
    if (workPlan.error) failed.workPlan = workPlan.error;
    if (!input.weeklySales) failed.weeklySales = input.weeklySalesError || 'долоо хоногийн борлуулалтын тайлан ачаалагдаагүй';
    const pres = new PptxGenJS();
    buildTeamDeck(pres, {
        projectName: input.projectName, meetingDate: input.meetingDate, range: input.range, generatedAt: stamp(),
        branding: branding.branding, backgrounds: branding.backgrounds, look: input.look, logo: branding.logo,
        plan: plan.data, activity: activity.data, meetings: meetings.data, negotiations: negotiations.data, weeklySales: input.weeklySales ?? null,
        workPlan: workPlan.data,
        slides, images: media.images, failed,
    });
    const fileName = weeklyDeckFileName(input.projectName, input.meetingDate, 'sales-team');
    await saveDeck(pres, fileName);
    return { fileName, failedImages: media.failed + branding.failed, failedSources: Object.keys(failed).length };
}
