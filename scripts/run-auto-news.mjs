import { runNews } from "./auto-news.mjs";
runNews({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  cloudflareToken: process.env.CLOUDFLARE_API_TOKEN,
  publishToken: process.env.AUTO_PUBLISH_TOKEN
}).catch(error => { console.error(error.message); process.exitCode = 1; });
