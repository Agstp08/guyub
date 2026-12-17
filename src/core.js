// Pure business rules — unit tested, no I/O.
export const DUSUN = ["Banaran","Belangan","Brambangan","Daleman","Dedean","Gunungan","Gumuk","Majan","Mantren","Pringapus","Salakan","Tunggul"];
export const ONGKIR = 3000, GRATIS_ANTAR_MIN = 50000, BAYAR_MUKA_MIN = 100000, FEE_OUTLET_PCT = 10;
export const ongkirFor = (subtotal, mode) => mode !== "antar" ? 0 : (subtotal >= GRATIS_ANTAR_MIN ? 0 : ONGKIR);
// Fee outlet only from center goods + delivery fee. Consignment: owner gets 100%.
export function splitMoney(items, ongkir) {
  let centerGoods = 0, consignmentGoods = 0;
  for (const i of items) (i.owner_type === "titipan" ? consignmentGoods += i.price * i.qty : centerGoods += i.price * i.qty);
  const feeOutlet = Math.round(centerGoods * FEE_OUTLET_PCT / 100) + ongkir;
  return { centerGoods, consignmentGoods, feeOutlet, hakTitipan: consignmentGoods,
    setoranPusat: centerGoods - Math.round(centerGoods * FEE_OUTLET_PCT / 100) };
}
export const needsPrepay = (buyer, total) => !buyer || (buyer.success_count ?? 0) === 0 || total >= BAYAR_MUKA_MIN || (buyer.no_show_count ?? 0) >= 2;
export const isBlocked = (buyer, nowIso) => !!(buyer?.blocked_until && buyer.blocked_until > nowIso);
export function afterNoShow(buyer, now = new Date()) {
  const n = (buyer.no_show_count ?? 0) + 1;
  return { no_show_count: n, blocked_until: n >= 3 ? new Date(now.getTime() + 7 * 864e5).toISOString() : (buyer.blocked_until ?? null) };
}
const FLOW = { baru:["disiapkan","batal","tidak_diambil"], disiapkan:["siap","batal","tidak_diambil"],
  siap:["selesai","dikirim","tidak_diambil"], dikirim:["selesai"], selesai:[], batal:[], tidak_diambil:[] };
export const canTransition = (from, to) => (FLOW[from] ?? []).includes(to);
export const pickupCode = seq => "A-" + String(seq).padStart(2, "0");
export function wibDate(d = new Date()) { // Asia/Jakarta = UTC+7, no DST
  return new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 10);
}
export const pickupDeadline = dateStr => `${dateStr}T17:00:00+07:00`;
export const validPhone = p => /^(\+?62|0)8\d{7,12}$/.test(String(p ?? "").replace(/[\s-]/g, ""));
export const normPhone = p => { let s = String(p).replace(/[\s-]/g, ""); if (s.startsWith("0")) s = "62" + s.slice(1); return s.replace(/^\+/, ""); };

export const COURIERS = { pos:{label:"Pos Indonesia",perKg:12000}, jne:{label:"JNE",perKg:15000}, jnt:{label:"J&T",perKg:14000}, sicepat:{label:"SiCepat",perKg:13000} };
export const shipCost = (courier, grams) => { const c=COURIERS[courier]; if(!c) return null; return c.perKg * Math.max(1, Math.ceil((grams||0)/1000)); };
export const matchSearch = (p,q) => !q || `${p.name} ${p.description||""} ${p.category||""}`.toLowerCase().includes(String(q).toLowerCase().trim());
