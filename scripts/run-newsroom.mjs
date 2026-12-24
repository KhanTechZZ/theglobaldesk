import { appendFile } from "node:fs/promises";
import { runNews } from "./newsroom-pipeline.mjs";

const settings = {
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  cloudflareToken: process.env.CLOUDFLARE_API_TOKEN,
  publishToken: process.env.AUTO_PUBLISH_TOKEN
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function summary(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, "### Newsroom automation\n\n" + message + "\n");
  }
}
let failure;
for (let attempt = 1; attempt <= 2; attempt++) {
  try {
    const result = await runNews(settings);
    if (failure && result.status === "retry-deferred") throw failure;
    await summary("Result: " + result.status + " (attempt " + attempt + ").");
    failure = null;
    break;
  } catch (error) {
    failure = error;
    console.error("Newsroom attempt " + attempt + " failed: " + error.message);
    if (attempt === 1) await sleep(15000);
  }
}
if (failure) {
  await summary("Publication failed. The next scheduled check will retry within the daily limits.");
  process.exitCode = 1;
}
