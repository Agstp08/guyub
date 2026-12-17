import { DUSUN, ongkirFor, splitMoney, needsPrepay, isBlocked, afterNoShow, canTransition, pickupCode, wibDate, pickupDeadline, validPhone, normPhone, COURIERS, shipCost } from "./core.js";
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
const err = (m, s = 400) => json({ error: m }, s);
async function sha(s) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); }
const rnd = n => [...crypto.getRandomValues(new Uint8Array(n))].map(x => x.toString(16).padStart(2, "0")).join("");
const now = () => new Date().toISOString();
const setupAttempts = new Map(); // per-isolate throttle for one-time setup
function setupRateLimited(req) {
  const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "unknown";
  const t = Date.now(), hits = (setupAttempts.get(ip) || []).filter(x => t - x < 10 * 60e3);
  hits.push(t); setupAttempts.set(ip, hits);
  return hits.length > 5;
}
const q = (db, sql, ...a) => db.prepare(sql).bind(...a);
async function seed(db) {
  const c = await q(db, "SELECT COUNT(*) n FROM outlets").first();
  if (c.n) return;
  const stmts = [];
  for (const d of DUSUN) stmts.push(q(db, "INSERT INTO outlets(dusun,name) VALUES(?,?)", d, `Outlet Guyub ${d}`));
  const prods = [["Bayam Hijau",5000,"paket","Dipanen sore, diantar malam, pagi ready di outlet dusunmu.","🥬"],
    ["Paket Sayur Sop",12000,"paket","Wortel, kentang, kol, buncis — satu paket, langsung masak.","🥕"],
    ["Telur Ayam Kampung",28000,"10 butir","Dari peternak tetangga, kuningnya pekat.","🥚"],
    ["Cabai Rawit",15000,"250 g","Pedasnya nampol, panen sore ini.","🌶️"],
    ["Tempe Daun",6000,"papan","Olahan tetangga, dibungkus daun pisang.","🍃"],
    ["Keripik Singkong",10000,"bungkus","Olahan hasil pertanian warga, renyah gurih.","🥔"],
    ["Bibit Cabai",8000,"polibag","Siap tanam di pekarangan rumah.","🌱"],
    ["Jamur Tiram",14000,"500 g","Segar dari kumbung warga.","🍄"]];
  for (const [name,price,unit,description,emoji] of prods) stmts.push(q(db,"INSERT INTO products(name,price,unit,description,emoji) VALUES(?,?,?,?,?)",name,price,unit,description,emoji));
  const slides = [["DISKON s.d. 31 DES","Panen sore, harga tetangga","Sayur dipanen sore di Nyukupi Farms, diantar malam, pagi ready di outlet dusunmu.","🥬","#15803d","promo"],
    ["GRATIS ANTAR","Belanja Rp50.000, diantar gratis","Diantar penjaga outlet dusunmu sendiri, jam 07.00–17.00.","🛵","#b45309","promo"],
    ["VIDEO PROMOSI","Dari kebun sore ke dapur pagi","Lihat perjalanan panen Nyukupi Farms sampai ke outlet dusun.","🎬","#166534","video"],
    ["BELANJAKAN SAUDARA","Jauh di rantau, dekat di dapur orang tua","Pilih outlet dusun tujuan, isi nama penerima. Barang keluar dari outlet terdekat penerima.","💚","#a16207","promo"]];
  slides.forEach((s,i)=>stmts.push(q(db,"INSERT INTO promo_slides(label,title,body,emoji,color,kind,sort) VALUES(?,?,?,?,?,?,?)",...s,i)));
  stmts.push(q(db,"INSERT INTO settings(key,value) VALUES('wa_number','081382381098')"));
  stmts.push(q(db,"INSERT INTO settings(key,value) VALUES('sample_data','1')"));
  await db.batch(stmts);
  // sample outlet stock for pilot demo (labelled in UI)
  const ps = (await q(db,"SELECT id FROM products ORDER BY id").all()).results;
  const os = (await q(db,"SELECT id FROM outlets ORDER BY id").all()).results;
  const st2 = [];
  for (const o of os) ps.slice(0,5).forEach((p,i)=>st2.push(q(db,"INSERT INTO outlet_stock(outlet_id,product_id,owner_type,qty) VALUES(?,?,'pusat',?)",o.id,p.id,10-i)));
  ps.forEach(p=>st2.push(q(db,"INSERT INTO center_stock(product_id,qty) VALUES(?,50)",p.id)));
  await db.batch(st2);
}
async function session(db, req) {
  const t = (req.headers.get("authorization")||"").replace("Bearer ","");
  if (!t) return null;
  const s = await q(db,"SELECT * FROM sessions WHERE token_hash=?", await sha(t)).first();
  return s && s.expires_at > now() ? s : null;
}
async function makeSession(db, role, outlet_id=null) {
  const t = rnd(24);
  await q(db,"INSERT INTO sessions(token_hash,role,outlet_id,expires_at) VALUES(?,?,?,?)",await sha(t),role,outlet_id,new Date(Date.now()+7*864e5).toISOString()).run();
  return t;
}
async function releaseOrder(db, o, status) {
  const items = (await q(db,"SELECT * FROM order_items WHERE order_id=?",o.id).all()).results;
  const stmts = [q(db,"UPDATE orders SET status=? WHERE id=? AND status=?",status,o.id,o.status)];
  for (const i of items) {
    stmts.push(q(db,"INSERT INTO outlet_stock(outlet_id,product_id,owner_type,owner_name,qty) VALUES(?,?,?,?,?) ON CONFLICT(outlet_id,product_id,owner_type,owner_name) DO UPDATE SET qty=qty+excluded.qty",o.outlet_id,i.product_id,i.owner_type,i.owner_name,i.qty));
    stmts.push(q(db,"INSERT INTO stock_movements(kind,outlet_id,product_id,qty,note,created_at) VALUES('lepas',?,?,?,?,?)",o.outlet_id,i.product_id,i.qty,`order ${o.id} ${status}`,now()));
  }
  await db.batch(stmts);
}
async function expireOrders(db) {
  const rows = (await q(db,"SELECT * FROM orders WHERE status IN ('baru','disiapkan','siap') AND deadline<>'' AND deadline<?",now()).all()).results;
  for (const o of rows) { await releaseOrder(db,o,"tidak_diambil");
    if (o.buyer_phone) { const b = await q(db,"SELECT * FROM buyers WHERE phone=?",o.buyer_phone).first();
      if (b) { const u = afterNoShow(b); await q(db,"UPDATE buyers SET no_show_count=?,blocked_until=? WHERE phone=?",u.no_show_count,u.blocked_until,o.buyer_phone).run(); } } }
}
const schemaReady=new WeakSet();
async function ensureSchema(db){
  if(schemaReady.has(db)) return;
  const cols=async t=>(await q(db,`PRAGMA table_info(${t})`).all()).results.map(r=>r.name);
  const pc=await cols("products"), oc=await cols("orders");
  const stmts=[];
  if(!pc.includes("ship_far")) stmts.push(q(db,"ALTER TABLE products ADD COLUMN ship_far INTEGER DEFAULT 0"));
  if(!pc.includes("weight_gram")) stmts.push(q(db,"ALTER TABLE products ADD COLUMN weight_gram INTEGER DEFAULT 500"));
  for(const [c,t] of [["courier","TEXT DEFAULT ''"],["shipping_address","TEXT DEFAULT ''"],["tracking_no","TEXT DEFAULT ''"],["ship_status","TEXT DEFAULT ''"]])
    if(!oc.includes(c)) stmts.push(q(db,`ALTER TABLE orders ADD COLUMN ${c} ${t}`));
  if(stmts.length) await db.batch(stmts);
  const umkm=[["Keripik Singkong UMKM",10000,"bungkus 250 g","Olahan singkong warga Gunungan, tahan kirim jauh, renyah gurih. Data contoh pilot.","🥔",250],
   ["Sambal Kemasan UMKM",25000,"botol 200 g","Sambal cabai kemasan segel, tahan kirim pos/jasa kirim. Data contoh pilot.","🌶️",300],
   ["Kopi Bubuk Wonogiri UMKM",45000,"pouch 200 g","Kopi bubuk sangrai kemasan pouch, siap kirim luar daerah. Data contoh pilot.","☕",250],
   ["Gula Aren Cetak UMKM",30000,"500 g","Gula aren cetak padat, awet dan aman dikirim jauh. Data contoh pilot.","🍯",550]];
  for(const [name,price,unit,description,emoji,weight] of umkm){
    const ex=await q(db,"SELECT id FROM products WHERE name=?",name).first();
    if(!ex){ const ins=await q(db,"INSERT INTO products(name,price,unit,description,emoji,category,ship_far,weight_gram) VALUES(?,?,?,?,?,'UMKM Kirim Jauh',1,?)",name,price,unit,description,emoji,weight).run();
      await q(db,"INSERT INTO center_stock(product_id,qty) VALUES(?,30) ON CONFLICT(product_id) DO NOTHING",ins.meta.last_row_id).run(); }
  }
  schemaReady.add(db);
}
async function asset(env, req, target) {
  if (!env.ASSETS) return err("not found",404);
  const r = await env.ASSETS.fetch(target ? new Request(target, req) : req);
  const p = new URL(target || req.url).pathname;
  if (p.endsWith(".html") || p === "/" || p === "/sw.js") {
    const h = new Headers(r.headers);
    h.set("cache-control", "no-cache, must-revalidate");
    return new Response(r.body, { status: r.status, headers: h });
  }
  return r;
}
export async function handle(req, env) {
  const db = env.DB, url = new URL(req.url), path = url.pathname;
  if (path === "/outlet" || path === "/pusat") return asset(env, req, new URL("/index.html", url));
  if (path === "/setup" || path === "/setup.html") return asset(env, req, new URL("/setup.html", url));
  if (!path.startsWith("/api/")) return asset(env, req);
  await seed(db); await ensureSchema(db); await expireOrders(db);
  const body = req.method === "POST" ? await req.json().catch(()=>({})) : {};
  const ses = await session(db, req);
  try {
  if (path === "/api/state") {
    const outlets = (await q(db,"SELECT id,dusun,name,manager FROM outlets WHERE active=1 ORDER BY id").all()).results;
    const slides = (await q(db,"SELECT * FROM promo_slides WHERE active=1 ORDER BY sort").all()).results;
    const wa = await q(db,"SELECT value FROM settings WHERE key='wa_number'").first();
    return json({ outlets, slides, waNumber: wa?.value ?? "", sample: true,
      branding: "Guyub warung sayur dan olahan hasil pertanian dan peternakan Nyukupi Farms" });
  }
  if (path === "/api/catalog") { // buyer: outlet stock only; UMKM shelf uses center stock for far shipping
    const oid = +url.searchParams.get("outlet"), needle = (url.searchParams.get("q")||"").trim();
    const like = `%${needle}%`;
    const rows = (await q(db,`SELECT p.*, COALESCE(SUM(s.qty),0) ready FROM products p
      LEFT JOIN outlet_stock s ON s.product_id=p.id AND s.outlet_id=? WHERE p.active=1 AND COALESCE(p.ship_far,0)=0
      AND (?='' OR p.name LIKE ? OR p.description LIKE ? OR p.category LIKE ?) GROUP BY p.id ORDER BY p.id`,oid,needle,like,like,like).all()).results;
    const umkm = (await q(db,`SELECT p.*, COALESCE(c.qty,0) ready FROM products p
      LEFT JOIN center_stock c ON c.product_id=p.id WHERE p.active=1 AND p.ship_far=1
      AND (?='' OR p.name LIKE ? OR p.description LIKE ? OR p.category LIKE ?) ORDER BY p.id`,needle,like,like,like).all()).results;
    return json({ products: rows, umkm, couriers: COURIERS });
  }
  if (path === "/api/wa/start" && req.method === "POST") {
    if (!validPhone(body.phone)) return err("Nomor HP tidak valid");
    const phone = normPhone(body.phone), code = String(1000 + Math.floor(Math.random()*9000));
    await q(db,"INSERT INTO wa_challenges(code,phone,expires_at) VALUES(?,?,?) ON CONFLICT(code) DO UPDATE SET phone=excluded.phone,expires_at=excluded.expires_at,used=0",code,phone,new Date(Date.now()+10*60e3).toISOString()).run();
    const wa = (await q(db,"SELECT value FROM settings WHERE key='wa_number'").first())?.value ?? "";
    return json({ code, waLink: `https://wa.me/${normPhone(wa)}?text=${encodeURIComponent("Verifikasi Guyub "+code)}`,
      pilot: env.WA_PILOT_SIMULATION === "1", message: "Tekan tombol, kirim pesan siap kirim dari WhatsApp-mu. Gratis, sekali tekan." });
  }
  if (path === "/api/wa/webhook" && req.method === "POST") {
    // Official WhatsApp Business webhook target. Pilot simulation only while sample number.
    const wa = (await q(db,"SELECT value FROM settings WHERE key='wa_number'").first())?.value ?? "";
    const pilot = env.WA_PILOT_SIMULATION === "1";
    if (!pilot && env.WA_WEBHOOK_SECRET && req.headers.get("x-wa-secret") !== env.WA_WEBHOOK_SECRET) return err("webhook tidak sah",401);
    if (!pilot && !env.WA_WEBHOOK_SECRET) return err("Webhook WA resmi belum disambung",503);
    const phone = normPhone(body.from ?? ""), m = String(body.text ?? "").match(/Verifikasi Guyub (\d{4})/);
    if (!m) return err("Format pesan tidak dikenal");
    const ch = await q(db,"SELECT * FROM wa_challenges WHERE code=? AND phone=? AND used=0 AND expires_at>?",m[1],phone,now()).first();
    if (!ch) return err("Kode tidak cocok / kedaluwarsa",404);
    await db.batch([q(db,"UPDATE wa_challenges SET used=1 WHERE code=?",m[1]),
      q(db,"INSERT INTO buyers(phone,name,verified) VALUES(?,?,1) ON CONFLICT(phone) DO UPDATE SET verified=1,name=COALESCE(NULLIF(excluded.name,''),buyers.name)",phone,body.name??"")]);
    return json({ verified: true, phone });
  }
  if (path === "/api/wa/status") {
    const b = await q(db,"SELECT phone,verified,success_count,no_show_count,blocked_until FROM buyers WHERE phone=?",normPhone(url.searchParams.get("phone")??"")).first();
    return json({ buyer: b ?? null });
  }
  if (path === "/api/order" && req.method === "POST") {
    const { outlet_id, items, mode="ambil", buyer_phone="", buyer_name="", recipient_name="", pay_method="tunai", idempotency_key } = body;
    if (!idempotency_key) return err("idempotency_key wajib");
    const dup = await q(db,"SELECT * FROM orders WHERE idempotency_key=?",idempotency_key).first();
    if (dup) return json({ order: dup, duplicate: true });
    if (!Array.isArray(items) || !items.length) return err("Keranjang kosong");
    const phone = buyer_phone ? normPhone(buyer_phone) : "";
    const buyer = phone ? await q(db,"SELECT * FROM buyers WHERE phone=?",phone).first() : null;
    if (mode !== "kasir") {
      if (!buyer?.verified) return err("Verifikasi WhatsApp dulu sebelum pesan online",403);
      if (isBlocked(buyer, now())) return err("Akun diblokir sementara karena 3x tidak diambil",403);
    }
    if (mode === "kirim") { // UMKM far shipping via Pos/courier, center stock, prepaid, address required
      const courier = body.courier || "", address = String(body.shipping_address||"").trim();
      if (!COURIERS[courier]) return err("Pilih jasa kirim: Pos, JNE, J&T, atau SiCepat");
      if (address.length < 15) return err("Alamat penerima lengkap wajib untuk kirim jauh");
      if (pay_method === "tunai") return err("Kirim jauh wajib bayar di muka transfer/QRIS",402);
      const lines=[]; let grams=0;
      for (const it of items) { const p=await q(db,"SELECT p.*,COALESCE(c.qty,0) ready FROM products p LEFT JOIN center_stock c ON c.product_id=p.id WHERE p.id=? AND p.active=1",it.product_id).first();
        if(!p || !p.ship_far) return err("Hanya produk rak UMKM Kirim Jauh yang bisa dikirim ekspedisi",409);
        if(!(it.qty>0) || p.ready < it.qty) return err("Stok UMKM tidak cukup",409);
        grams += (p.weight_gram||500)*it.qty;
        lines.push({product_id:p.id,name:p.name,price:p.price,qty:+it.qty,owner_type:"pusat",owner_name:""}); }
      const subtotal=lines.reduce((a,l)=>a+l.price*l.qty,0), ongkir=shipCost(courier,grams), total=subtotal+ongkir;
      const stmts=lines.map(l=>q(db,"UPDATE center_stock SET qty=qty-? WHERE product_id=? AND qty>=?",l.qty,l.product_id,l.qty));
      const res=await db.batch(stmts);
      if(res.some(r=>(r.meta?.changes??0)===0)){ const back=lines.filter((l,i)=>(res[i].meta?.changes??0)>0).map(l=>q(db,"UPDATE center_stock SET qty=qty+? WHERE product_id=?",l.qty,l.product_id)); if(back.length)await db.batch(back); return err("Stok berubah, coba lagi",409); }
      const split=splitMoney(lines,0), date=wibDate();
      const ins=await q(db,`INSERT INTO orders(idempotency_key,outlet_id,buyer_phone,buyer_name,recipient_name,mode,status,pickup_code,pickup_date,deadline,subtotal,ongkir,total,fee_outlet,hak_titipan,setoran_pusat,pay_method,prepaid,paid,cash_received,change_amount,created_at,courier,shipping_address,ship_status)
        VALUES(?,?,?,?,?,'antar','baru','',?,'',?,?,?,0,0,?,?,1,0,0,0,?,?,?,'menunggu_kirim')`,
        idempotency_key,outlet_id||6,phone,buyer_name,recipient_name||buyer_name,date,subtotal,ongkir,total,split.setoranPusat,pay_method,now(),courier,address).run();
      const oid2=ins.meta.last_row_id;
      const st=lines.map(l=>q(db,"INSERT INTO order_items(order_id,product_id,name,price,qty,owner_type,owner_name) VALUES(?,?,?,?,?,?,?)",oid2,l.product_id,l.name,l.price,l.qty,l.owner_type,l.owner_name));
      lines.forEach(l=>st.push(q(db,"INSERT INTO stock_movements(kind,outlet_id,product_id,qty,note,created_at) VALUES('kirim_jauh',?,?,?,?,?)",outlet_id||6,l.product_id,-l.qty,`order ${oid2} ${courier}`,now())));
      await db.batch(st);
      const order=await q(db,"SELECT * FROM orders WHERE id=?",oid2).first();
      return json({order,items:lines,shipping:{courier,label:COURIERS[courier].label,grams,ongkir,note:"Ongkir perkiraan per kg, dikonfirmasi admin via WhatsApp sebelum kirim."}});
    }
    // resolve stock rows (center goods first, then consignment), validate all before writing
    const lines = [];
    for (const it of items) {
      let need = +it.qty; if (!(need > 0)) return err("Jumlah tidak valid");
      const rows = (await q(db,"SELECT s.*,p.name,p.price FROM outlet_stock s JOIN products p ON p.id=s.product_id WHERE s.outlet_id=? AND s.product_id=? AND s.qty>0 ORDER BY s.owner_type='titipan'",outlet_id,it.product_id).all()).results;
      for (const r of rows) { if (!need) break; const take = Math.min(need, r.qty);
        lines.push({ stock_id:r.id, product_id:r.product_id, name:r.name, price:r.price, qty:take, owner_type:r.owner_type, owner_name:r.owner_name }); need -= take; }
      if (need) return err("Stok outlet tidak cukup",409);
    }
    const subtotal = lines.reduce((a,l)=>a+l.price*l.qty,0), ongkir = ongkirFor(subtotal, mode), total = subtotal + ongkir;
    const prepaid = mode !== "kasir" && needsPrepay(buyer, total) ? 1 : 0;
    if (prepaid && pay_method === "tunai") return err("Pembeli baru / order besar wajib bayar di muka transfer/QRIS",402);
    const split = splitMoney(lines, ongkir), date = wibDate();
    // atomic-ish: conditional decrements; abort batch effect by checking changes via guard row
    const stmts = [];
    for (const l of lines) stmts.push(q(db,"UPDATE outlet_stock SET qty=qty-? WHERE id=? AND qty>=?",l.qty,l.stock_id,l.qty));
    const res = await db.batch(stmts);
    if (res.some(r => (r.meta?.changes ?? 0) === 0)) { // rollback increments for those that succeeded
      const back = lines.filter((l,i)=>(res[i].meta?.changes??0)>0).map(l=>q(db,"UPDATE outlet_stock SET qty=qty+? WHERE id=?",l.qty,l.stock_id));
      if (back.length) await db.batch(back);
      return err("Stok berubah, coba lagi",409);
    }
    await q(db,"INSERT INTO counters(outlet_id,date,seq) VALUES(?,?,1) ON CONFLICT(outlet_id,date) DO UPDATE SET seq=seq+1",outlet_id,date).run();
    const seq = (await q(db,"SELECT seq FROM counters WHERE outlet_id=? AND date=?",outlet_id,date).first()).seq;
    const code = mode === "kasir" ? "" : pickupCode(seq);
    const ins = await q(db,`INSERT INTO orders(idempotency_key,outlet_id,buyer_phone,buyer_name,recipient_name,mode,status,pickup_code,pickup_date,deadline,subtotal,ongkir,total,fee_outlet,hak_titipan,setoran_pusat,pay_method,prepaid,paid,cash_received,change_amount,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, idempotency_key,outlet_id,phone,buyer_name,recipient_name||buyer_name,mode,
      mode==="kasir"?"selesai":"baru",code,date,mode==="kasir"?"":pickupDeadline(date),subtotal,ongkir,total,split.feeOutlet,split.hakTitipan,split.setoranPusat,
      pay_method,prepaid,mode==="kasir"?1:0,body.cash_received??0,Math.max(0,(body.cash_received??0)-total),now()).run();
    const oid = ins.meta.last_row_id;
    const st = lines.map(l=>q(db,"INSERT INTO order_items(order_id,product_id,name,price,qty,owner_type,owner_name) VALUES(?,?,?,?,?,?,?)",oid,l.product_id,l.name,l.price,l.qty,l.owner_type,l.owner_name));
    lines.forEach(l=>st.push(q(db,"INSERT INTO stock_movements(kind,outlet_id,product_id,qty,note,created_at) VALUES('jual',?,?,?,?,?)",outlet_id,l.product_id,-l.qty,`order ${oid}`,now())));
    await db.batch(st);
    const order = await q(db,"SELECT * FROM orders WHERE id=?",oid).first();
    return json({ order, items: lines, invoice: mode==="kasir" ? order : undefined });
  }
  // ---- auth ----
  if (path === "/api/login/outlet" && req.method === "POST") {
    const o = await q(db,"SELECT * FROM outlets WHERE phone=? AND active=1",normPhone(body.phone??"")).first();
    if (!o || !o.pin_hash || await sha(o.pin_salt + body.pin) !== o.pin_hash) return err("Nomor HP / PIN salah",401);
    return json({ token: await makeSession(db,"outlet",o.id), outlet: { id:o.id, dusun:o.dusun, name:o.name } });
  }
  if (path === "/api/login/pusat" && req.method === "POST") {
    const h = (await q(db,"SELECT value FROM settings WHERE key='center_hash'").first())?.value;
    if (!h) return err("Pusat belum diatur. Jalankan setup awal.",503);
    const [salt, hash] = h.split(":");
    if (await sha(salt + body.password) !== hash) return err("Kata sandi salah",401);
    return json({ token: await makeSession(db,"pusat") });
  }
  if (path === "/api/setup/status" && req.method === "GET") {
    return json({ configured: !!(await q(db,"SELECT value FROM settings WHERE key='center_hash'").first()) });
  }
  if (path === "/api/setup" && req.method === "POST") { // one-time: first password wins, then locked forever
    if (setupRateLimited(req)) return err("Terlalu banyak percobaan, coba lagi nanti",429);
    if ((await q(db,"SELECT value FROM settings WHERE key='center_hash'").first())) return err("Sudah diatur",409);
    if (!body.center_password || String(body.center_password).length < 8) return err("Sandi Pusat minimal 8 karakter");
    const salt = rnd(8);
    const ins = await q(db,"INSERT INTO settings(key,value) VALUES('center_hash',?) ON CONFLICT(key) DO NOTHING",salt+":"+await sha(salt+body.center_password)).run();
    if (!(ins.meta?.changes)) return err("Sudah diatur",409);
    return json({ ok: true, note: "Login Pusat, lalu atur HP+PIN tiap outlet. PIN tidak pernah ditampilkan." });
  }
  const needOutlet = () => ses?.role === "outlet" || ses?.role === "pusat";
  const myOutlet = () => ses.role === "pusat" ? +(body.outlet_id ?? url.searchParams.get("outlet")) : ses.outlet_id;
  if (path === "/api/outlet/orders") { if (!needOutlet()) return err("Login outlet dulu",401);
    const oid = myOutlet();
    const orders = (await q(db,"SELECT * FROM orders WHERE outlet_id=? ORDER BY id DESC LIMIT 100",oid).all()).results;
    return json({ orders }); }
  if (path === "/api/outlet/stock") { if (!needOutlet()) return err("Login outlet dulu",401);
    const rows = (await q(db,"SELECT s.*,p.name,p.price,p.unit FROM outlet_stock s JOIN products p ON p.id=s.product_id WHERE s.outlet_id=? ORDER BY p.id",myOutlet()).all()).results;
    const products = (await q(db,"SELECT * FROM products WHERE active=1").all()).results;
    return json({ stock: rows, products }); }
  if (path === "/api/outlet/titipan" && req.method === "POST") { if (!needOutlet()) return err("Login outlet dulu",401);
    if (!body.owner_name || !(body.qty > 0)) return err("Nama pemilik dan jumlah wajib");
    await q(db,"INSERT INTO outlet_stock(outlet_id,product_id,owner_type,owner_name,qty) VALUES(?,?,'titipan',?,?) ON CONFLICT(outlet_id,product_id,owner_type,owner_name) DO UPDATE SET qty=qty+excluded.qty",myOutlet(),body.product_id,body.owner_name,body.qty).run();
    return json({ ok: true }); }
  if (path === "/api/order/status" && req.method === "POST") { if (!needOutlet()) return err("Login outlet dulu",401);
    const o = await q(db,"SELECT * FROM orders WHERE id=?",body.order_id).first();
    if (!o || (ses.role==="outlet" && o.outlet_id !== ses.outlet_id)) return err("Order tidak ditemukan",404);
    if (!canTransition(o.status, body.status)) return err(`Status ${o.status} tidak bisa ke ${body.status}`,409);
    if (body.status === "disiapkan" && o.prepaid && !o.paid) return err("Tandai bayar di muka diterima dulu",402);
    if (body.status === "selesai" && o.pickup_code && body.pickup_code !== o.pickup_code) return err("Nomor urut ambil tidak cocok",403);
    if (body.status === "batal" || body.status === "tidak_diambil") {
      await releaseOrder(db,o,body.status);
      if (body.status==="tidak_diambil" && o.buyer_phone) { const b=await q(db,"SELECT * FROM buyers WHERE phone=?",o.buyer_phone).first();
        if (b){const u=afterNoShow(b); await q(db,"UPDATE buyers SET no_show_count=?,blocked_until=? WHERE phone=?",u.no_show_count,u.blocked_until,o.buyer_phone).run();} }
    } else {
      await q(db,"UPDATE orders SET status=?,paid=CASE WHEN ?='selesai' THEN 1 ELSE paid END WHERE id=?",body.status,body.status,o.id).run();
      if (body.status==="selesai" && o.buyer_phone) await q(db,"UPDATE buyers SET success_count=success_count+1 WHERE phone=?",o.buyer_phone).run();
    }
    return json({ ok: true }); }
  if (path === "/api/order/paid" && req.method === "POST") { if (!needOutlet()) return err("Login outlet dulu",401);
    await q(db,"UPDATE orders SET paid=1 WHERE id=? AND outlet_id=?",body.order_id,myOutlet()).run(); return json({ ok:true }); }
  if (path === "/api/outlet/kas") { if (!needOutlet()) return err("Login outlet dulu",401);
    const r = await q(db,`SELECT COUNT(*) orders,COALESCE(SUM(total),0) omzet,COALESCE(SUM(fee_outlet),0) fee,
      COALESCE(SUM(hak_titipan),0) hak_titipan,COALESCE(SUM(setoran_pusat),0) setoran FROM orders
      WHERE outlet_id=? AND status='selesai'`,myOutlet()).first();
    return json({ kas: r }); }
  // ---- pusat ----
  const needPusat = () => ses?.role === "pusat";
  if (path.startsWith("/api/pusat/") && !needPusat()) return err("Login Pusat dulu",401);
  if (path === "/api/pusat/kirim") {
    const orders=(await q(db,"SELECT * FROM orders WHERE courier<>'' ORDER BY id DESC LIMIT 100").all()).results;
    return json({orders});
  }
  if (path === "/api/pusat/kirim/status" && req.method === "POST") {
    const o=await q(db,"SELECT * FROM orders WHERE id=? AND courier<>''",body.order_id).first(); if(!o) return err("Order kirim tidak ditemukan",404);
    const shipStatus=body.ship_status||o.ship_status, tracking=body.tracking_no??o.tracking_no;
    let status=o.status;
    if(shipStatus==="dikirim"){ if(!tracking) return err("Nomor resi wajib saat dikirim"); status="dikirim"; }
    if(shipStatus==="selesai") status="selesai";
    if(shipStatus==="disiapkan") status="disiapkan";
    await q(db,"UPDATE orders SET status=?,ship_status=?,tracking_no=?,paid=CASE WHEN ?='selesai' THEN 1 ELSE paid END WHERE id=?",status,shipStatus,tracking,shipStatus,o.id).run();
    return json({ok:true,status,ship_status:shipStatus,tracking_no:tracking});
  }
  if (path === "/api/pusat/state") {
    const outlets = (await q(db,"SELECT id,dusun,name,manager,phone FROM outlets ORDER BY id").all()).results;
    const products = (await q(db,"SELECT p.*,COALESCE(c.qty,0) center_qty FROM products p LEFT JOIN center_stock c ON c.product_id=p.id ORDER BY p.id").all()).results;
    const slides = (await q(db,"SELECT * FROM promo_slides ORDER BY sort").all()).results;
    const wa = (await q(db,"SELECT value FROM settings WHERE key='wa_number'").first())?.value ?? "";
    const report = await q(db,`SELECT COUNT(*) orders,COALESCE(SUM(total),0) omzet,COALESCE(SUM(fee_outlet),0) fee,
      COALESCE(SUM(hak_titipan),0) hak_titipan FROM orders WHERE status='selesai'`).first();
    const problems = (await q(db,"SELECT * FROM orders WHERE status='tidak_diambil' ORDER BY id DESC LIMIT 50").all()).results;
    const perOutlet = (await q(db,`SELECT o.dusun,o.name,COUNT(ord.id) orders,COALESCE(SUM(ord.total),0) omzet
      FROM outlets o LEFT JOIN orders ord ON ord.outlet_id=o.id AND ord.status='selesai' GROUP BY o.id ORDER BY o.id`).all()).results;
    const kirim=(await q(db,"SELECT * FROM orders WHERE courier<>\'\' ORDER BY id DESC LIMIT 50").all()).results;
    return json({ outlets, products, slides, waNumber: wa, report, problems, perOutlet, kirim });
  }
  if (path === "/api/pusat/outlet" && req.method === "POST") {
    const o = await q(db,"SELECT * FROM outlets WHERE id=?",body.id).first(); if (!o) return err("Outlet tidak ada",404);
    const salt = body.pin ? rnd(8) : o.pin_salt, hash = body.pin ? await sha(salt + body.pin) : o.pin_hash;
    if (body.pin && !/^\d{4}$/.test(body.pin)) return err("PIN harus 4 angka");
    await q(db,"UPDATE outlets SET name=?,manager=?,phone=?,pin_salt=?,pin_hash=? WHERE id=?",
      body.name ?? o.name, body.manager ?? o.manager, body.phone ? normPhone(body.phone) : o.phone, salt, hash, body.id).run();
    return json({ ok: true }); }
  if (path === "/api/pusat/panen" && req.method === "POST") {
    if (!(body.qty > 0)) return err("Jumlah panen tidak valid");
    await db.batch([q(db,"INSERT INTO center_stock(product_id,qty) VALUES(?,?) ON CONFLICT(product_id) DO UPDATE SET qty=qty+excluded.qty",body.product_id,body.qty),
      q(db,"INSERT INTO stock_movements(kind,product_id,qty,note,created_at) VALUES('panen_sore',?,?,?,?)",body.product_id,body.qty,"panen sore Nyukupi Farms",now())]);
    return json({ ok: true }); }
  if (path === "/api/pusat/kirim-malam" && req.method === "POST") {
    const c = await q(db,"SELECT qty FROM center_stock WHERE product_id=?",body.product_id).first();
    if (!c || c.qty < body.qty || !(body.qty > 0)) return err("Stok pusat tidak cukup",409);
    const dec = await q(db,"UPDATE center_stock SET qty=qty-? WHERE product_id=? AND qty>=?",body.qty,body.product_id,body.qty).run();
    if (!(dec.meta?.changes)) return err("Stok pusat berubah, coba lagi",409);
    await db.batch([q(db,"INSERT INTO outlet_stock(outlet_id,product_id,owner_type,qty) VALUES(?,?,'pusat',?) ON CONFLICT(outlet_id,product_id,owner_type,owner_name) DO UPDATE SET qty=qty+excluded.qty",body.outlet_id,body.product_id,body.qty),
      q(db,"INSERT INTO stock_movements(kind,outlet_id,product_id,qty,note,created_at) VALUES('kirim_malam',?,?,?,?,?)",body.outlet_id,body.product_id,body.qty,"kirim malam, pagi ready",now())]);
    return json({ ok: true }); }
  if (path === "/api/pusat/product" && req.method === "POST") {
    if (body.id) await q(db,"UPDATE products SET name=?,price=?,unit=?,description=?,category=? WHERE id=?",body.name,body.price,body.unit,body.description,body.category,body.id).run();
    else await q(db,"INSERT INTO products(name,price,unit,description,category,emoji) VALUES(?,?,?,?,?,?)",body.name,body.price,body.unit??"paket",body.description??"",body.category??"Sayur panen sore",body.emoji??"🥬").run();
    return json({ ok: true }); }
  if (path === "/api/pusat/slide" && req.method === "POST") {
    await q(db,"UPDATE promo_slides SET label=?,title=?,body=?,active=? WHERE id=?",body.label,body.title,body.body,body.active?1:0,body.id).run();
    return json({ ok: true }); }
  if (path === "/api/pusat/wa" && req.method === "POST") {
    await q(db,"INSERT INTO settings(key,value) VALUES('wa_number',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",body.wa_number).run();
    return json({ ok: true }); }
  if (path === "/api/pusat/export") { // backup/export JSON
    const tables = ["outlets","products","center_stock","outlet_stock","buyers","orders","order_items","stock_movements","promo_slides"];
    const out = {}; for (const t of tables) out[t] = (await q(db,`SELECT * FROM ${t}`).all()).results;
    out.outlets = out.outlets.map(({pin_salt,pin_hash,...r})=>r);
    return json({ exported_at: now(), ...out }); }
  return err("Endpoint tidak dikenal",404);
  } catch (e) { return err("Server: " + e.message, 500); }
}
export default { fetch: (req, env) => handle(req, env) };
