import { addExtra } from "puppeteer-extra";
import puppeteerCore from "puppeteer-core";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
const puppeteer = addExtra(puppeteerCore); puppeteer.use(StealthPlugin());
const UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
const headless = process.argv[2]==="headless";
const b = await puppeteer.launch({ headless, executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", userDataDir:"/Users/I529208/Repositories/game-claimer/chrome-profile", args:["--profile-directory=Default","--disable-blink-features=AutomationControlled","--user-agent="+UA,"--window-size=1440,900"], ignoreDefaultArgs:["--enable-automation"], defaultViewport:null });
const page=(await b.pages())[0]??await b.newPage();
await page.setUserAgent(UA);
await page.goto("https://luna.amazon.com/claims/home",{waitUntil:"networkidle2"});
await new Promise(r=>setTimeout(r,2500));
const btn = await page.$('[data-a-target="sign-in-button"],[data-testid="sign-in-button"]');
if(btn){ await btn.click(); await new Promise(r=>setTimeout(r,3500)); }
if(await page.$('#ap_email')){ await page.type('#ap_email',process.env.AMAZON_EMAIL); await page.click('#continue'); await new Promise(r=>setTimeout(r,4000)); }
// password page: type password into #ap_password, submit via #signInSubmit (NOT #continue which is passkey)
let pwTyped=false;
if(await page.$('#ap_password')){ await page.type('#ap_password',process.env.AMAZON_PASSWORD); pwTyped=true;
  if(await page.$('#signInSubmit')){ await page.click('#signInSubmit'); } 
  await new Promise(r=>setTimeout(r,6000));
}
const info = await page.evaluate(()=>({url:location.href, title:document.title, loggedIn: location.href.includes("luna.amazon.com") && !document.querySelector('[data-a-target="sign-in-button"]'), hasQR: !!document.querySelector('img[src*="qr"],canvas,[class*=passkey]'), body:(document.body.innerText||"").replace(/\s+/g," ").slice(0,160)}));
console.log(`[${headless?"HEADLESS":"HEADFUL"}] pwTyped=${pwTyped}`, JSON.stringify(info,null,2));
await b.close();
