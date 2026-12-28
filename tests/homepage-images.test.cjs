const test = require("node:test");
const assert = require("node:assert/strict");
const { imageIdentity, distinctHomeImages } = require("../shared/homepage-images.cjs");

test("lead and latest cards retain images when no alternative exists", () => {
  const posts = [
    { data: { image: "https://thegdesk.com/images/airport.jpg?v=1", title: "Lead" } },
    { data: { image: "/images/airport.jpg?v=2", title: "Update" } },
    { data: { image: "/images/other.jpg", title: "Other" } },
    { data: { image: "", title: "Brief" } }
  ];
  const result = distinctHomeImages(posts);
  assert.deepEqual(result.map(p => p.homeImage), [posts[0].data.image, posts[1].data.image, "/images/other.jpg", ""]);
  assert.equal(posts[1].homeImage, undefined);
  assert.equal(imageIdentity("https://www.thegdesk.com/images/airport.jpg?utm_source=x"), "/images/airport.jpg");
});

test("Beirut airport updates use different credited photographs", () => {
  const posts = Array.from({ length: 4 }, () => ({
    data: { image: "https://thegdesk.com/images/newsroom/library/beirut-airport.jpg", title: "Beirut airport travel update" }
  }));
  const result = distinctHomeImages(posts);
  assert.equal(new Set(result.map(p => imageIdentity(p.homeImage))).size, 4);
  assert.ok(result.slice(1).every(p => p.homeImageCredit?.source));
});
