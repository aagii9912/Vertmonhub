/**
 * Property Types for Vertmon Hub Real Estate Platform
 */

// Property type enum
export type PropertyType = 'apartment' | 'house' | 'office' | 'land' | 'commercial';

// Property status enum
export type PropertyStatus = 'available' | 'reserved' | 'sold' | 'rented' | 'barter';

// Lead status enum
export type LeadStatus = 'new' | 'contacted' | 'viewing_scheduled' | 'offered' | 'negotiating' | 'closed_won' | 'closed_lost';

// Lead source
export type LeadSource = 'messenger' | 'facebook' | 'instagram' | 'website' | 'referral' | 'phone' | 'facebook_ads' | 'google_ads' | 'tv' | 'radio' | 'meeting' | 'event' | 'board' | 'other';

/**
 * Property Interface
 */
export interface Property {
    id: string;
    shop_id: string;

    // Basic Info
    name: string;
    description: string | null;
    type: PropertyType;

    // Pricing
    price: number;
    price_per_sqm: number | null;
    currency: string;

    // Specifications
    size_sqm: number | null;
    rooms: number | null;
    bedrooms: number | null;
    bathrooms: number | null;
    floor: string | null;
    year_built: number | null;

    // Location
    address: string | null;
    district: string | null;
    city: string;
    location_lat: number | null;
    location_lng: number | null;

    // Status
    status: PropertyStatus;
    is_active: boolean;
    is_featured: boolean;

    // Media
    images: string[];
    video_url: string | null;
    virtual_tour_url: string | null;

    // Features
    features: string[];
    amenities: string[];

    // Meta
    views_count: number;
    inquiries_count: number;

    // Timestamps
    created_at: string;
    updated_at: string;
}

/**
 * Lead Interface (Real Estate CRM)
 */
export interface Lead {
    id: string;
    shop_id: string;
    project_id: string | null;
    customer_id: string | null;
    property_id: string | null;

    // Lead Info
    status: LeadStatus;
    source: LeadSource;

    // Customer Info
    customer_name: string | null;
    customer_phone: string | null;
    customer_email: string | null;

    // Requirements
    budget_min: number | null;
    budget_max: number | null;
    preferred_type: PropertyType | null;
    preferred_district: string | null;
    preferred_rooms: number | null;
    preferred_size_min: number | null;
    preferred_size_max: number | null;

    // Timeline
    move_in_date: string | null;
    urgency: 'urgent' | 'normal' | 'flexible';

    // CRM Integration
    hubspot_deal_id: string | null;
    hubspot_contact_id: string | null;

    // Attribution (Facebook Ads / UTM)
    fbclid: string | null;
    utm_source: string | null;
    utm_medium: string | null;
    utm_campaign: string | null;
    utm_content: string | null;
    utm_term: string | null;
    facebook_campaign_id: string | null;
    facebook_adset_id: string | null;
    facebook_ad_id: string | null;
    /** Маягт илгээсэн хуудас: `event/<slug>` эсвэл `site` (миграци 20261013120000) */
    landing_page?: string | null;
    landing_page_name?: string | null;
    landing_page_url?: string | null;
    /** Хуудасны зориулалт: event | social_ad | general */
    landing_page_purpose?: string | null;
    /** Өөр сайтаас шилжсэн бол тэр сайтын домэйн */
    referrer_host?: string | null;

    // Activity
    last_contact_at: string | null;
    next_followup_at: string | null;
    viewing_scheduled_at: string | null;

    // Notes
    notes: string | null;
    internal_notes: string | null;

    // Assignment
    assigned_to: string | null;
    /** Хариуцагч борлуулалтын менежерийн нэр (миграци 20260617120000) */
    sales_manager_name?: string | null;
    /** Лидийн ангилал (lead_categories, төслийн тохиргоо; NULL = ангилалгүй) — миграци 20261004161000 */
    category_id?: string | null;

    // Conversion
    converted_at: string | null;
    conversion_value: number | null;

    // Timestamps
    created_at: string;
    updated_at: string;
}

/**
 * Property Viewing Interface
 */
export interface PropertyViewing {
    id: string;
    lead_id: string | null;
    property_id: string;

    // Scheduling
    scheduled_at: string;
    duration_minutes: number;

    // Status
    status: 'scheduled' | 'completed' | 'cancelled' | 'no_show';

    // Feedback
    customer_feedback: string | null;
    agent_notes: string | null;
    interest_level: number | null;

    // Timestamps
    created_at: string;
    completed_at: string | null;
}

/**
 * Property Search Filters
 */
export interface PropertySearchFilters {
    type?: PropertyType;
    status?: PropertyStatus;
    min_price?: number;
    max_price?: number;
    min_size?: number;
    max_size?: number;
    rooms?: number;
    district?: string;
    city?: string;
    is_featured?: boolean;
}

/**
 * Loan Calculator Input
 */
export interface LoanCalculatorInput {
    amount: number;      // Principal amount
    rate: number;        // Annual interest rate (%)
    years: number;       // Loan term in years
}

/**
 * Loan Calculator Result
 */
export interface LoanCalculatorResult {
    monthly_payment: number;
    total_payment: number;
    total_interest: number;
    principal: number;
}

/**
 * Property Contract — Excel-ээс импортолсон гэрээний бүх өгөгдөл
 * (Mongolian sales-tracking workbook structure)
 */
/** `transferred` — ERP-ээс импортолсон «Тоот шилжсэн» (тоот солигдсон); эзэмшигч солих биш. */
export type ContractStatus = 'active' | 'closed' | 'cancelled' | 'transferred';

export interface PropertyContract {
    id: string;
    shop_id: string;

    // Бүтээгдэхүүн / орон сууц
    product_type: string;            // residential, parking, industry, commercial
    block_name: string | null;
    building_number: string | null;
    floor: string | null;
    unit_number: string | null;      // Шинэ тоот
    legacy_unit_number: string | null; // Тоот (хуучин)
    unit_label: string | null;       // Сууцны тэмдэглэгээ (4a)
    unit_type: string | null;        // Айлын төрөл (G)
    model: string | null;            // Загвар (4B)
    rooms: number | null;
    contracted_area: number | null;

    // Үнэ
    first_price: number | null;
    price_per_sqm: number | null;
    total_price: number | null;

    // Урьдчилгаа
    prepayment_condition: string | null;
    prepayment_percent: number | null;
    prepayment_due: number | null;
    prepayment_paid: number | null;
    prepayment_paid_cash: number | null;
    prepayment_paid_barter: number | null;

    // Төлбөрийн нийт байдал
    paid_amount: number | null;
    paid_percent: number | null;
    balance: number | null;
    penalty_amount: number | null;
    overdue_days: number | null;
    /** Төлбөр хоцролт ₮ — HUB/ERP файлын огноогоор (overdue_as_of); overdue_days-аас тусдаа, cron бичихгүй. */
    overdue_amount?: number | null;
    /** overdue_amount-ийн файлын огноо (YYYY-MM-DD). */
    overdue_as_of?: string | null;

    // Гэрээ
    contract_number: string | null;
    contract_date: string | null;
    contract_status: ContractStatus;
    payment_condition: string | null;
    remaining_payment_condition: string | null;

    // Борлуулалт
    sales_channel: string | null;
    /** «Суваг» (barter | properties) — гэрээ үүсэхэд л; migration 20261208130000-аас өмнө байхгүй (undefined). */
    contract_channel?: string | null;
    sales_manager: string | null;
    bank_status: string | null;
    barter_status: string | null;
    barter_type: string | null;
    balance_payment_method: string | null;

    // Худалдан авагч
    customer_name: string | null;
    customer_first_name: string | null;
    customer_last_name: string | null;
    customer_registration: string | null;
    /** Жагсаалтын API-аас: сүүлийн HUB файлын «Бэлэн төлөлт» / «Бартер» (талбар байхгүй = файлд тулгагдаагүй, null = файлд хоосон). DB багана биш. */
    hub_cash_paid?: number | null;
    hub_barter?: number | null;
    customer_phone: string | null;
    customer_mobile: string | null;

    // Огноо
    order_date: string | null;
    commissioning_date: string | null;

    // CRM
    hubspot_contact_id: string | null;
    lead_id?: string | null;
    /** «Сэжим (хаанаас ирсэн)» (sales_referral_sources); migration-ий өмнө байхгүй. */
    referral_source_id?: string | null;
    /** Жагсаалтын API-ийн нэмсэн нэр (`referral_source_id`-ийн нэр, архивласан ч). */
    referral_source_name?: string | null;
    /** Одоогийн эзэмшигчийн харилцагч (шилжүүлэгт солигдоно). */
    customer_id?: string | null;
    project_id?: string | null;
    notes?: string | null;
    vat_rate?: number | null;
    vat_amount?: number | null;

    // Timestamps
    created_at: string;
    updated_at: string;
    deleted_at?: string | null;
}

/**
 * Гэрээний эзэмшигчийн өөрчлөлтийн түүхийн мөр (`contract_transfers`, append-only).
 * transfer = өөр хүнд шилжүүлсэн, rename = ижил хүний нэр засвар. Мөнгөн дүн нь
 * шилжүүлэх үеийн хуулбар; гэрээний төлсөн дүн, үлдэгдэл энэ мөрөөр өөрчлөгдөхгүй.
 */
export interface ContractTransfer {
    id: string;
    contract_id: string;
    kind: 'transfer' | 'rename';
    effective_date: string;
    from_customer_id: string | null;
    from_customer_name: string | null;
    from_first_name: string | null;
    from_last_name: string | null;
    from_registration: string | null;
    from_phone: string | null;
    from_mobile: string | null;
    to_customer_id: string | null;
    to_customer_name: string;
    to_first_name: string | null;
    to_last_name: string | null;
    to_registration: string | null;
    to_phone: string | null;
    to_mobile: string | null;
    total_price_at_transfer: number | null;
    paid_amount_at_transfer: number | null;
    balance_at_transfer: number | null;
    reason: string | null;
    created_by_name: string | null;
    created_at: string;
}

/**
 * Гэрээний жагсаалтын статистик
 */
export interface ContractStats {
    total: number;
    closed: number;
    active: number;
    total_sales: number;
    total_paid: number;
    total_balance: number;
    overdue_count: number;
}
