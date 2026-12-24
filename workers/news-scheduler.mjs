import { runNews } from "../scripts/auto-news.mjs";

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runNews({
      accountId: env.CLOUDFLARE_ACCOUNT_ID,
      cloudflareToken: env.CLOUDFLARE_API_TOKEN,
      publishToken: env.AUTO_PUBLISH_TOKEN
    }));
  }
};
