# Mandala Garden сайтын лид → Hub (2026-12-02)

Төлөв: код бэлэн; production-д `MANDALA_SITE_LEAD_SECRET` тохируулсны дараа ажиллана. `MANDALA_SITE_LEAD_PROJECT_ID` хоосон бол «Mandala Garden» нэртэй ганц төслийг ашиглана (олон эсвэл байхгүй бол 503).

## Урсгал

1. Mandala Garden сайт (`aagii9912/mandala-garden`, landing page builder) маягтын хүсэлтийг өөрийн DB-д (`leads`) хадгална.
2. Хариу өгсний дараа (`after()`) хүсэлтийг `POST /api/integrations/mandala/leads` руу дамжуулна:
   `Authorization: Bearer <MANDALA_SITE_LEAD_SECRET>`.
3. Hub лидийг `MANDALA_SITE_LEAD_PROJECT_ID` төсөлд `insertLeadOnce`-оор үүсгэнэ. Менежер оноохгүй («Хариуцагчгүй» дараалал).
4. Амжилтгүй бол сайт `hub_synced_at`-гүй хүсэлтээ өдөр бүр (`/api/cron/hub-sync`) дахин илгээнэ.
   `client_request_id` = сайтын `leads.id` тул дахин илгээлт давхардал үүсгэхгүй, лидийн мөрийг өөрчлөхгүй.

## Хүсэлт

```json
{
  "requestId": "<сайтын leads.id, UUID>",
  "name": "Бат", "phone": "+61412345678", "email": "bat@example.com",
  "message": "Улс: Австрали\nХот: Perth",
  "interest": "2 Өрөө, 3 Өрөө",
  "page": { "slug": "webinar", "title": "Онлайн уулзалт", "url": "https://mandalagarden.mn/webinar" },
  "attribution": { "utmSource": "fb", "utmMedium": "paid", "utmCampaign": "…", "utmId": "…", "adsetId": "…", "adId": "…", "fbclid": "…", "referrerHost": "l.facebook.com" }
}
```

Хариу: `200 { ok, leadId, duplicate }`, `400` буруу өгөгдөл, `401` түлхүүр, `409` requestId өөр төсөлд, `503` тохиргоогүй.

## Баганууд (`lib/leads/mandala-site.ts`)

- `landing_page` = `mandala/<slug>`, `landing_page_name` = хуудасны нэр, `landing_page_url` = query-гүй хаяг.
- Attribution-ыг `parseElysiumAttribution`-оор талбар бүрээр шалгана (буруу утга лид татгалзахгүй); `source` нь `landingLeadSource`.
- `notes`: гарчиг, хуудас, сонирхол, маягтын нэмэлт мэдээлэл.

## Тохиргоо

- Hub (Vercel): `MANDALA_SITE_LEAD_SECRET`; заавал биш `MANDALA_SITE_LEAD_PROJECT_ID` (Mandala Garden-ий `projects.id`).
- Сайт (Vercel): `VERTMONHUB_LEAD_URL=https://www.vertmon.mn/api/integrations/mandala/leads`, `VERTMONHUB_LEAD_SECRET` (Hub-ийнхтэй ижил).
