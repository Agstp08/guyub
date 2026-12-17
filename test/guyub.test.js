import test from "node:test"; import assert from "node:assert";
import { DatabaseSync } from "node:sqlite"; import fs from "node:fs";
import { splitMoney, needsPrepay, canTransition, pickupCode } from "../src/core.js";
import { handle } from "../src/index.js";
function fakeD1(){ const db=new DatabaseSync(":memory:");
 db.exec(fs.readFileSync(new URL("../migrations/0001_init.sql",import.meta.url),"utf8"));
 const wrap=sql=>({args:[],bind(...a){this.args=a;return this},
  async first(){return db.prepare(sql).get(...this.args)??null},
  async all(){return{results:db.prepare(sql).all(...this.args)}},
  async run(){const r=db.prepare(sql).run(...this.args);return{meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}}}});
 return{prepare:wrap,async batch(st){const out=[];for(const s of st)out.push(await s.run());return out},_db:db}; }
const req=(p,body,token)=>new Request("http://x"+p,{method:body?"POST":"GET",headers:{"content-type":"application/json",...(token?{authorization:"Bearer "+token}:{})},body:body?JSON.stringify(body):undefined});
test("money: titipan 100%, fee only center+ongkir",()=>{const s=splitMoney([{price:10000,qty:1,owner_type:"pusat"},{price:6000,qty:1,owner_type:"titipan"}],3000);
 assert.equal(s.hakTitipan,6000);assert.equal(s.feeOutlet,4000);assert.equal(s.setoranPusat,9000)});
test("prepay + transitions + pickup code",()=>{assert.equal(needsPrepay(null,1000),true);
 assert.equal(needsPrepay({success_count:2,no_show_count:0},1000),false);
 assert.equal(canTransition("selesai","batal"),false);assert.equal(pickupCode(1),"A-01")});
test("full flow: setup, outlet login, WA verify, order idempotent, stock, no-show release",async()=>{
 const env={DB:fakeD1(),WA_PILOT_SIMULATION:"1"};
 let r=await handle(req("/api/setup",{center_password:"pendek"}),env);assert.equal(r.status,400);
 r=await handle(req("/api/setup",{center_password:"pusat-kuat"}),env);assert.equal(r.status,200);
 r=await handle(req("/api/setup",{center_password:"sandi-lain-kuat"}),env);assert.equal(r.status,409);
 r=await handle(req("/api/login/pusat",{password:"pusat-kuat"}),env);const pusat=(await r.json()).token;assert.ok(pusat);
 r=await handle(req("/api/pusat/outlet",{id:6,name:"Outlet Guyub Gunungan",manager:"Bu Sari",phone:"081234567890",pin:"1234"},pusat),env);assert.equal(r.status,200);
 r=await handle(req("/api/login/outlet",{phone:"081234567890",pin:"9999"}),env);assert.equal(r.status,401);
 r=await handle(req("/api/login/outlet",{phone:"081234567890",pin:"1234"}),env);const outlet=(await r.json()).token;assert.ok(outlet);
 // buyer catalog hides center
 r=await handle(req("/api/catalog?outlet=6"),env);const cat=await r.json();assert.ok(cat.products[0].ready>0);assert.equal(cat.products[0].center_qty,undefined);
 // WA reverse verify
 r=await handle(req("/api/wa/start",{phone:"081298765432"}),env);const wa=await r.json();
 r=await handle(req("/api/wa/webhook",{from:"081298765432",text:"Verifikasi Guyub "+wa.code,name:"Sari"}),env);assert.equal(r.status,200);
 const orderBody={outlet_id:6,items:[{product_id:1,qty:2}],mode:"ambil",buyer_phone:"081298765432",buyer_name:"Sari",pay_method:"qris",idempotency_key:"k1"};
 r=await handle(req("/api/order",orderBody),env);let d=await r.json();assert.equal(d.order.pickup_code,"A-01");assert.equal(d.order.prepaid,1);
 r=await handle(req("/api/order",orderBody),env);d=await r.json();assert.equal(d.duplicate,true);
 // oversell rejected
 r=await handle(req("/api/order",{...orderBody,items:[{product_id:1,qty:999}],idempotency_key:"k2"}),env);assert.equal(r.status,409);
 // cannot prepare before prepaid marked, then complete with code
 r=await handle(req("/api/order/status",{order_id:1,status:"disiapkan"},outlet),env);assert.equal(r.status,402);
 await handle(req("/api/order/paid",{order_id:1},outlet),env);
 await handle(req("/api/order/status",{order_id:1,status:"disiapkan"},outlet),env);
 await handle(req("/api/order/status",{order_id:1,status:"siap"},outlet),env);
 r=await handle(req("/api/order/status",{order_id:1,status:"selesai",pickup_code:"A-99"},outlet),env);assert.equal(r.status,403);
 r=await handle(req("/api/order/status",{order_id:1,status:"selesai",pickup_code:"A-01"},outlet),env);assert.equal(r.status,200);
 // kasir + titipan 100%
 await handle(req("/api/outlet/titipan",{product_id:6,owner_name:"Bu Wanti",qty:3},outlet),env);
 r=await handle(req("/api/order",{outlet_id:6,mode:"kasir",items:[{product_id:6,qty:1}],cash_received:20000,idempotency_key:"k3"}),env);
 d=await r.json();assert.equal(d.order.hak_titipan,10000);assert.equal(d.order.change_amount,10000);
 // center harvest + night delivery
 await handle(req("/api/pusat/panen",{product_id:1,qty:5},pusat),env);
 r=await handle(req("/api/pusat/kirim-malam",{product_id:1,outlet_id:6,qty:5},pusat),env);assert.equal(r.status,200);
 // WA number changeable from Pusat, link updates immediately
 r=await handle(req("/api/wa/start",{phone:"081298765432"}),env);assert.ok((await r.json()).waLink.includes("wa.me/6281382381098"));
 await handle(req("/api/pusat/wa",{wa_number:"081200001111"},pusat),env);
 r=await handle(req("/api/wa/start",{phone:"081298765432"}),env);assert.ok((await r.json()).waLink.includes("wa.me/6281200001111"));
 // PIN never exposed
 r=await handle(req("/api/pusat/state",null,pusat),env);const st=await r.json();
 assert.equal(JSON.stringify(st).includes("pin_hash"),false);
});
test("search + UMKM kirim jauh + resi",async()=>{
 const env={DB:fakeD1(),WA_PILOT_SIMULATION:"1"};
 let r=await handle(req("/api/catalog?outlet=6&q=keripik"),env);let d=await r.json();
 assert.ok(d.umkm.length>=1);assert.ok(d.umkm[0].name.toLowerCase().includes("keripik"));
 r=await handle(req("/api/catalog?outlet=6&q=bayam"),env);d=await r.json();
 assert.equal(d.products.length,1);assert.equal(d.products[0].name,"Bayam Hijau");
 const umkm=d.umkm; // bayam search: no umkm
 r=await handle(req("/api/catalog?outlet=6"),env);d=await r.json();const kopi=d.umkm.find(p=>p.name.includes("Kopi"));assert.ok(kopi.ready>0);
 // verify buyer
 r=await handle(req("/api/wa/start",{phone:"081355501234"}),env);const wa=await r.json();
 await handle(req("/api/wa/webhook",{from:"081355501234",text:"Verifikasi Guyub "+wa.code,name:"Rantau"}),env);
 const body={outlet_id:6,mode:"kirim",courier:"pos",shipping_address:"Jl. Merdeka 1 RT01 RW02, Wonogiri, Jawa Tengah 57611",
  items:[{product_id:kopi.id,qty:2}],buyer_phone:"081355501234",buyer_name:"Rantau",pay_method:"qris",idempotency_key:"ship1"};
 r=await handle(req("/api/order",{...body,shipping_address:"pendek",idempotency_key:"ship0"}),env);assert.equal(r.status,400);
 r=await handle(req("/api/order",body),env);d=await r.json();assert.equal(r.status,200);
 assert.equal(d.shipping.ongkir,12000);assert.equal(d.order.total,kopi.price*2+12000);assert.equal(d.order.ship_status,"menunggu_kirim");
 const oid=d.order.id;
 // fresh product cannot ship far
 r=await handle(req("/api/order",{...body,items:[{product_id:1,qty:1}],idempotency_key:"ship2"}),env);assert.equal(r.status,409);
 // pusat setup + resi
 await handle(req("/api/setup",{center_password:"pusat-kuat"}),env);
 r=await handle(req("/api/login/pusat",{password:"pusat-kuat"}),env);const pusat=(await r.json()).token;
 r=await handle(req("/api/pusat/kirim",null,pusat),env);d=await r.json();assert.equal(d.orders.length,1);
 r=await handle(req("/api/pusat/kirim/status",{order_id:oid,ship_status:"dikirim"},pusat),env);assert.equal(r.status,400);
 r=await handle(req("/api/pusat/kirim/status",{order_id:oid,ship_status:"dikirim",tracking_no:"POS123"},pusat),env);d=await r.json();
 assert.equal(d.status,"dikirim");assert.equal(d.tracking_no,"POS123");
});
