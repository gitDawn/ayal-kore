// The reader that runs on Simania's inventory page. Kept free of other imports, because the site
// also serves it as a script (/simania-reader.js) that the bookmarklet loads, so changes here
// reach the bookmark without dragging it to the bookmarks bar again.
import type { SimaniaRaw } from './simania';

export const SITE_ORIGIN = 'https://haayal-kore.codata-io.app';
export const SIMANIA_ORIGIN = 'https://simania.co.il';
export const SIMANIA_INVENTORY = `${SIMANIA_ORIGIN}/sellers/inventory`;
export const MESSAGE_KIND = 'simania-items';

const FIELDS: (keyof SimaniaRaw)[] = [
  'ownedId', 'bookId', 'bookTitle', 'bookAuthor', 'publisher', 'year', 'price', 'conditionText',
  'categoryName', 'subcategoryName', 'hasImage', 'updatedAt', 'sellerCount',
  'isCheapest', 'isMostExpensive', 'hasDemand', 'isExclusive', 'isStale',
  'marketMinPrice', 'marketMaxPrice', 'marketAvgPrice', 'viewsCount',
];

/** Which copies to read: those updated on Simania within this period (newest first). Passed to the reader in the address. */
export type TimeLimit = 'day' | 'week' | 'month' | 'all';
export const TIME_LIMITS: TimeLimit[] = ['day', 'week', 'month', 'all'];
export const DEFAULT_LIMIT: TimeLimit = 'week';
const LIMIT_DAYS: Record<TimeLimit, number> = { day: 1, week: 7, month: 30, all: 0 };
export const HASH_KEY = 'haayal-since';

/** Runs on Simania's inventory page: reads the store's list, most recently updated first
 *  (100 per request, paced), and stops at the first copy updated before the period in the address.
 *  Sends the list to the site tab that opened it, or saves it as a file when there is no such tab. */
export const READER = `(async()=>{
const O=${JSON.stringify(SITE_ORIGIN)},F=${JSON.stringify(FIELDS)};
const box=document.createElement('div');
box.style.cssText='position:fixed;top:12px;left:12px;z-index:2147483647;background:#5b4636;color:#fff;padding:14px 18px;border-radius:10px;font:16px/1.5 Arial,sans-serif;direction:rtl;box-shadow:0 4px 16px rgba(0,0,0,.3);max-width:360px';
document.body.appendChild(box);
if(location.hostname!=='simania.co.il'||!location.pathname.startsWith('/sellers/inventory')){box.textContent='יש להפעיל את הסימנייה בעמוד "המלאי שלי" בסימניה.';return}
const D=${JSON.stringify(LIMIT_DAYS)},m=location.hash.match(/${HASH_KEY}=(day|week|month|all)/),since=m?m[1]:${JSON.stringify(DEFAULT_LIMIT)};
const cut=D[since]?Date.now()-D[since]*864e5:0;
const items=[];let pages=0,total=0,done=false;
try{for(let p=1;;p++){let j=null;
for(let a=0;a<3&&!j;a++){const r=await fetch('/api/sellers/inventory?page='+p+'&pageSize=100&scope=store&filter=all&sort=updated-desc',{credentials:'include'});
if(r.ok)j=await r.json();else await new Promise(s=>setTimeout(s,2000))}
if(!j)throw new Error('לא הצלחתי לקרוא את עמוד '+p);
for(const i of j.items){if(cut&&!(Date.parse(i.updatedAt)>=cut)){done=true;break}items.push(Object.fromEntries(F.map(k=>[k,i[k]??null])))}
pages=p;total=j.totalPages;
box.textContent='קורא את המלאי מסימניה: '+items.length+' עותקים'+(cut?'':' ('+p+' מתוך '+j.totalPages+' עמודים)');
if(done||p>=j.totalPages)break;await new Promise(s=>setTimeout(s,250))}
const data={kind:${JSON.stringify(MESSAGE_KIND)},fetchedAt:new Date().toISOString(),since,pages,totalPages:total,items};
if(window.opener){window.opener.postMessage(data,O);box.textContent='נקראו '+items.length+' עותקים ונשלחו לאתר. אפשר לסגור את הלשונית הזו ולחזור לאתר.'}
else{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));a.download='simania-'+new Date().toISOString().slice(0,10)+'.json';document.body.appendChild(a);a.click();
box.textContent='נקראו '+items.length+' עותקים ונשמרו לקובץ. העלו את הקובץ בלשונית "סימניה" באתר.'}}
catch(e){box.textContent='שגיאה: '+(e&&e.message||e)}})();`;

export const BRIDGE_KEY = 'haayal-job=bridge';
export const BRIDGE_READY = 'simania-bridge-ready';
export const BRIDGE_CALL = 'simania-bridge';
export const BRIDGE_REPLY = 'simania-bridge-reply';

/**
 * Runs on Simania's inventory page when the site opened it as a bridge ("הוספה לסימניה"):
 * answers the site tab that opened it, and only that tab, with two operations:
 *   search  look a title up in Simania's catalog;
 *   add     add books to the store's stock (bookId, price, condition 1–5), one request each;
 *   offers  the sellers' offers for one book, read from the book's page on Simania
 *           (price, condition, seller, days since the seller was last seen on Simania, and the copy's id);
 *   price   change the price of copies already in the store's stock (ownedId, price), one request each.
 */
export const BRIDGE = `(()=>{
const O=${JSON.stringify(SITE_ORIGIN)};
if(window.__haayalBridge)return;window.__haayalBridge=true;
const box=document.createElement('div');
box.style.cssText='position:fixed;top:12px;left:12px;z-index:2147483647;background:#5b4636;color:#fff;padding:14px 18px;border-radius:10px;font:16px/1.5 Arial,sans-serif;direction:rtl;box-shadow:0 4px 16px rgba(0,0,0,.3);max-width:360px';
document.body.appendChild(box);
if(!window.opener){box.textContent='יש לפתוח את הלשונית הזו מהכפתור באתר האיל הקורא (הוספה לסימניה).';return}
let added=0,repriced=0;const show=()=>{box.textContent='מחובר לאתר האיל הקורא. השאירו את הלשונית הזו פתוחה וחזרו לאתר.'+(added?' נוספו '+added+' ספרים.':'')+(repriced?' עודכן מחיר ל־'+repriced+' עותקים.':'')};show();
const pick=i=>({bookId:i.bookId,title:i.bookTitle,author:i.bookAuthor,year:i.year,publisher:i.publisher,owned:!!i.isOwned,status:i.status,avg:i.marketAvgPrice,min:i.marketMinPrice,max:i.marketMaxPrice,sellers:i.sellerCount});
async function search(q){const r=await fetch('/api/sellers/inventory?page=1&pageSize=8&scope=catalog&filter=all&sort=relevance&includeCounts=false&search='+encodeURIComponent(q),{credentials:'include'});if(!r.ok)throw new Error('search '+r.status);const j=await r.json();return (j.items||[]).map(pick)}
async function offers(id){const r=await fetch('/bookdetails.php?item_id='+encodeURIComponent(id),{credentials:'include'});if(!r.ok)throw new Error('offers '+r.status);const t=(await r.text()).replace(/\\\\"/g,'"');const now=Date.now(),seen=new Set(),out=[];const f=(s,re)=>{const m=s.match(re);return m?m[1]:null};for(const m of t.matchAll(/\\{"ownedId":[^{}]*\\}/g)){const s=m[0],oid=f(s,/"ownedId":(\\d+)/);if(!oid||seen.has(oid))continue;seen.add(oid);const ls=Date.parse(f(s,/"lastSeen":"([^"]*)"/)||'');out.push({ownedId:Number(oid),price:Number(f(s,/"price":([\\d.]+)/))||0,condition:Number(f(s,/"conditionValue":(\\d+)/))||0,inStock:f(s,/"inStock":(true|false)/)!=='false',userId:Number(f(s,/"userId":(\\d+)/))||0,days:isNaN(ls)?null:Math.floor((now-ls)/864e5)})}return out}
async function price(items){const out=[];for(const it of items){try{const r=await fetch('/api/sellers/inventory/'+encodeURIComponent(it.ownedId),{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({price:it.price})});let body=null;try{body=await r.json()}catch(e){}out.push({ownedId:it.ownedId,ok:r.ok,status:r.status,error:r.ok?null:(body&&(body.error||body.message))||null});if(r.ok){repriced++;show()}}catch(e){out.push({ownedId:it.ownedId,ok:false,status:0,error:String(e&&e.message||e)})}await new Promise(s=>setTimeout(s,300))}return out}
async function add(items){const out=[];for(const it of items){try{const r=await fetch('/api/sellers/inventory',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({bookId:it.bookId,price:it.price,condition:it.condition})});let body=null;try{body=await r.json()}catch(e){}out.push({bookId:it.bookId,ok:r.ok,status:r.status,error:r.ok?null:(body&&(body.error||body.message))||null});if(r.ok){added++;show()}}catch(e){out.push({bookId:it.bookId,ok:false,status:0,error:String(e&&e.message||e)})}await new Promise(s=>setTimeout(s,300))}return out}
window.addEventListener('message',async e=>{if(e.origin!==O||e.source!==window.opener)return;const m=e.data;if(!m||m.kind!==${JSON.stringify(BRIDGE_CALL)})return;
let reply;try{const result=m.op==='search'?await search(String(m.q||'')):m.op==='add'?await add(Array.isArray(m.items)?m.items:[]):m.op==='offers'?await offers(Number(m.bookId)):m.op==='price'?await price(Array.isArray(m.items)?m.items:[]):null;reply={ok:true,result}}catch(err){reply={ok:false,error:String(err&&err.message||err)}}
window.opener.postMessage({kind:${JSON.stringify(BRIDGE_REPLY)},id:m.id,...reply},O)});
window.opener.postMessage({kind:${JSON.stringify(BRIDGE_READY)}},O);
})();`;

/** The code served at /simania-reader.js: the bridge when the site asked for one, otherwise the stock reader. */
export const READER_SCRIPT = `if(location.hash.indexOf(${JSON.stringify(BRIDGE_KEY)})>=0){${BRIDGE}}else{${READER}}`;

/** The bookmark itself: loads the current reader from the site, so it never needs replacing. */
export const BOOKMARKLET = `javascript:${encodeURIComponent(
  `(()=>{const s=document.createElement('script');s.src=${JSON.stringify(`${SITE_ORIGIN}/simania-reader.js`)}+'?t='+Date.now();document.body.appendChild(s)})();`,
)}`;

