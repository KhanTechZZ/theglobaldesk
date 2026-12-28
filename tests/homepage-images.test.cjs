const test = require("node:test");
const assert = require("node:assert/strict");
const { imageIdentity, distinctHomeImages } = require("../shared/homepage-images.cjs");

test("lead and latest cards never repeat the same image", () => {
  const posts = [
    { data: { image: "https://thegdesk.com/images/airport.jpg?v=1", title: "Lead" } },
    { data: { image: "/images/airport.jpg?v=2", title: "Update" } },
    { data: { image: "/images/other.jpg", title: "Other" } },
    { data: { image: "", title: "Brief" } }
  ];
  const result = distinctHomeImages(posts);
  assert.deepEqual(result.map(p => p.homeImage), [posts[0].data.image, "", "/images/other.jpg", ""]);
  assert.equal(posts[1].homeImage, undefined);
  assert.equal(imageIdentity("https://www.thegdesk.com/images/airport.jpg?utm_source=x"), "/images/airport.jpg");
});
