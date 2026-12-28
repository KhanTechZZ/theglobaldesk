import { appendFile } from "node:fs/promises";
import { runNews } from "./newsroom-pipeline.mjs";
import { AUTOMATIC_PUBLISHING_ENABLED } from "../shared/news-automation-state.mjs";

const settings = {
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  cloudflareToken: process.env.CLOUDFLARE_API_TOKEN,
  publishToken: process.env.AUTO_PUBLISH_TOKEN
};

async function summary(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, "### Newsroom automation\n\n" + message + "\n\n");
  }
}

if (!AUTOMATIC_PUBLISHING_ENABLED) {
  await summary("Automatic publishing is paused.");
  process.exit(0);
}

try {
  const result = await runNews(settings);
  await summary("Result: " + result.status + (result.skipped ? ". Skipped: " + JSON.stringify(result.skipped) : ""));
  const response = await fetch("https://thegdesk.com/api/auto-publish?quota=1", {
    headers: { Authorization: `Bearer ${settings.publishToken}` }, signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("Publishing status could not be checked (" + response.status + ")");
  const quota = await response.json();
  await summary(`Published today in Dhaka: ${quota.dailyCount}/${quota.limit}. Due so far: ${quota.dueCount}. Last publication: ${quota.lastPublishedAt || "none"}.`);
  if (result.status === "waiting-for-image" || result.status === "waiting-for-quality") {
    console.error("::error::No story met the source, length and unused photo requirements. Candidates remain queued.");
    process.exitCode = 1;
  } else if (quota.overdueMinutes >= 60) {
    if (result.status === "published") {
      console.warn("::warning::A story was published, but another slot remains overdue.");
    } else {
      console.error("::error::A publishing slot is at least 60 minutes overdue.");
      process.exitCode = 1;
    }
    await summary("An overdue slot remains. The next eligible attempt will retry.");
  }
} catch (error) {
  console.error("::error::Newsroom publication failed: " + error.message);
  await summary("Publication failed. The next eligible scheduled attempt will retry. Reason: " + error.message);
  process.exitCode = 1;
}
