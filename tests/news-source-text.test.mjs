import test from "node:test";
import assert from "node:assert/strict";
import { extractArticleText } from "../scripts/news-source-text.mjs";
import { editorialIssue } from "../shared/news-editorial.mjs";

test("extracts article paragraphs and skips restricted pages", () => {
  const html = "<article><p>Airport access roads reopened after the disruption ended.</p><p>Passengers were advised to check their flight schedules.</p></article>";
  assert.match(extractArticleText(html), /Airport access roads reopened/);
  assert.equal(extractArticleText('<script type="application/ld+json">{"isAccessibleForFree":false}</script>' + html), "");
});

test("rejects short headlines, descriptions and bodies", () => {
  assert.match(editorialIssue({ title: "Short" }), /Headline/);
  assert.match(editorialIssue({ title: "A descriptive headline with enough characters for publication", seoTitle: "A descriptive SEO headline with enough characters for publication" }), /Description/);
  const fields = {
    title: "A descriptive headline with enough characters for publication",
    seoTitle: "A descriptive SEO headline with enough characters for publication",
    description: "A detailed description of the development and the people affected by the changes in airport access and travel arrangements.",
    seoDescription: "A detailed description of the development and the people affected by the changes in airport access, including the latest information for travellers and airlines.",
    body: "A short report.\n\nAnother paragraph.\n\nA final paragraph."
  };
  assert.match(editorialIssue(fields), /Body/);
});
