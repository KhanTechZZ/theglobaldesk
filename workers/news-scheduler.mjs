import { runNews } from "../scripts/newsroom-pipeline.mjs";

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runNews({ ai: env.AI, publishToken: env.AUTO_PUBLISH_TOKEN, maxImageCandidates: 1 })
      .then(result => console.log("Newsroom scheduled result:", result.status)));
  }
};
