import { addExtra } from "puppeteer-extra";
import puppeteerCore from "puppeteer-core";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
const puppeteer = addExtra(puppeteerCore); puppeteer.use(StealthPlugin());
const UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
const b = await puppeteer.launch({ headless:false, executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", userDataDir:"/Users/I529208/Repositories/game-claimer/chrome-profile", args:["--profile-directory=Default","--disable-blink-features=AutomationControlled","--user-agent="+UA,"--window-size=1440,900","--remote-debugging-port=9222"], ignoreDefaultArgs:["--enable-automation"], defaultViewport:null });
const page=(await b.pages())[0]??await b.newPage();
await page.setUserAgent(UA);
await page.goto("https://luna.amazon.com/claims/home",{waitUntil:"networkidle2"});
await new Promise(r=>setTimeout(r,2500));
const btn = await page.$('[data-a-target="sign-in-button"],[data-testid="sign-in-button"]');
if(btn){ await btn.click(); await new Promise(r=>setTimeout(r,3500)); }
// enter email, continue
if(await page.$('#ap_email')){ await page.type('#ap_email',process.env.AMAZON_EMAIL); await page.click('#continue'); await new Promise(r=>setTimeout(r,4000)); }
// a passkey QR modal likely auto-appeared. Click Cancel.
const clickByText = async (txt) => page.evaluate((t)=>{ for(const e of document.querySelectorAll("button,a,span")){ if((e.textContent||"").trim().toLowerCase()===t){ e.click(); return true; } } return false; }, txt);
const cancelled = await clickByText("cancel");
console.log("clicked Cancel?", cancelled);
await new Promise(r=>setTimeout(r,2500));
// now is a password field usable? also try a "sign in with password" link
const afterCancel = await page.evaluate(()=>{
  const vis = el => { if(!el) return false; const r=el.getBoundingClientRect(); const s=getComputedStyle(el); return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"; };
  const pw=document.querySelector('#ap_password');
  const links=[...document.querySelectorAll("a,button")].map(e=>(e.textContent||"").trim()).filter(t=>/password|another way|other way|different/i.test(t)).slice(0,6);
  return { pwExists:!!pw, pwVisible:vis(pw), passwordLinks:links, url:location.href };
});
console.log(JSON.stringify(afterCancel,null,2));
// if there's a "use password" type link, click it and recheck
await b.disconnect(); // leave browser open for you to inspect
