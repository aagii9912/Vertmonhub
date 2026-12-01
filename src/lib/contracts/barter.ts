/**
 * Бартер гэрээ (багийн хүсэлт 2026-12-01): `property_contracts.sales_channel` «Бартер» — гүйцэтгэгчид бартераар гарсан байр,
 * борлуулалтын багийн гэрээ биш. Лхагвын тайлангийн гэрээний жагсаалт, сарын гүйцэтгэл, төлөвлөгөөний биелэлтэд ОРОХГҮЙ;
 * давхрын зураглалд «Бартер» баганаар хэвээр (`report-inventory.ts`). Гэрээний хуудсаас «Бартер гэрээ» гэж тэмдэглэнэ
 * (HUB гэрээний жагсаалтад суваг ирдэггүй). Client-safe.
 */
export const BARTER_CHANNEL = 'Бартер';
export const isBarterChannel = (channel: string | null | undefined): boolean => /бартер/i.test(channel ?? '');
