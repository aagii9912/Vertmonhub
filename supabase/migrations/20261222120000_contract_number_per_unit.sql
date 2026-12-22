-- Нэг гэрээний дугаар хэд хэдэн байранд (2026-12-22): ERP нэг гэрээгээр нэг захиалагчид хэд хэдэн байр (ж: зогсоол + агуулах)
-- зардаг. Hub байр бүрт нэг гэрээний мөр хадгалдаг тул «дугаар төсөлд нэг л удаа» гэсэн индекс ийм файлыг бүхэлд нь хаадаг байв.
--
-- • uq_contracts_shop_number (shop_id, contract_number) → uq_contracts_shop_number_unit (… + product_type + unit_label).
--   Нэг байранд нэг дугаар хоёр удаа бүртгэгдэхгүй хэвээр (цуцалсан гэрээ ч тооцогдоно, устгасан нь үгүй — өмнөх шигээ).
--   Төрөл хэрэгтэй: зогсоол, агуулахын код давтагддаг («Б1-15 (01)»). Байргүй (unit_label NULL: /admin/import, AI-ийн гэрээ) мөр
--   '' гэж тооцогдоно — тэдгээрийн дунд дугаар өмнөх шигээ ганц.
-- • «Бүх байр нэг захиалагчийнх» дүрэм DB-д БИШ, импортын төлөвлөгөөнд (lib/contracts/list-import.ts `numberClash`): нэг байрыг нь
--   хожим «Гэрээ шилжүүлэх»-ээр өөр хүнд шилжүүлэх нь зөв үйлдэл.
--
-- Хуучин индексийг migrations биш supabase/manual/2026-06-29_contract_dedup_unique.sql үүсгэсэн тул IF EXISTS.
-- Мөр өөрчлөхгүй. Шинэ индекс хуучнаасаа сул нөхцөл тул одоогийн өгөгдөл дээр зөрчилгүй. Дахин ажиллуулж болно.
-- Кодыг deploy хийхээс ӨМНӨ ажиллуулна (өмнөх код ийм файлыг урьдчилан харахад л хаадаг тул хуучин кодтой ч аюулгүй).

CREATE UNIQUE INDEX IF NOT EXISTS uq_contracts_shop_number_unit
    ON public.property_contracts (shop_id, contract_number, COALESCE(product_type, ''), COALESCE(unit_label, ''))
    WHERE deleted_at IS NULL AND contract_number IS NOT NULL;

COMMENT ON INDEX public.uq_contracts_shop_number_unit IS
    'Нэг дугаар нэг байранд нэг л удаа; нэг захиалагчийн хэд хэдэн байр нэг дугаартай байж болно (импорт захиалагчийг шалгана).';

DROP INDEX IF EXISTS public.uq_contracts_shop_number;
