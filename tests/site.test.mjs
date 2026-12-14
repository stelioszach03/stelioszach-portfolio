import test from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
const publicRoot = new URL("../public/", import.meta.url);
const html = (
  await readFile(new URL("index.html", publicRoot), "utf8")
).replace(/\s+/g, " ");
const css = await readFile(new URL("assets/site.css", publicRoot), "utf8");
const script = await readFile(new URL("assets/site.js", publicRoot), "utf8");

test("semantic static page delivers the author and every section before JavaScript", () => {
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<h1[^>]*> Stelios <span[^>]*>Zacharioudakis<\/span> <\/h1>/);
  for (const title of [
    "Selected work",
    "Live demos",
    "BSc thesis",
    "ongoing, unpublished research",
    "Head Engineer",
    "Completed June 2026",
  ])
    assert.ok(html.includes(title), title);
  assert.doesNotMatch(html, /<noscript>.*enable javascript/i);
});

test("every same-page destination exists and IDs are unique", () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, hash] of html.matchAll(/href="#([^"]+)"/g))
    assert.ok(ids.includes(hash), hash);
});

test("three featured demos and two additional tools link to all five live routes", async () => {
  const local = [...html.matchAll(/(?:href|src)="(\/[^"#?]+)[^"]*"/g)].map(
    (m) => m[1],
  );
  const demoLinks = new Set(local.filter((href) => href.startsWith("/demos/")));
  assert.deepEqual([...demoLinks].sort(), [
    "/demos/deid/",
    "/demos/forgerl/",
    "/demos/fraud-graph/",
    "/demos/mta-scan/",
    "/demos/mta-scan/data/mta-scan-study.pdf",
    "/demos/smt-verify/",
  ]);
  const study = await readFile(new URL("../demo-services/mta-scan/static/data/mta-scan-study.pdf", publicRoot));
  assert.equal(study.subarray(0, 5).toString(), "%PDF-");
  for (const view of ["history", "stations", "recorded", "network", "stops"]) {
    assert.ok(html.includes("/demos/mta-scan/?view=" + view));
  }
  const sitemap = await readFile(new URL("sitemap.xml", publicRoot), "utf8");
  for (const route of ["deid", "mta-scan", "fraud-graph", "smt-verify"]) {
    assert.ok(sitemap.includes(`/demos/${route}/`), `${route} stays discoverable`);
    assert.ok((await stat(new URL(`../demo-services/${route}/static/index.html`, publicRoot))).size > 0);
  }
  assert.ok(sitemap.includes("/demos/forgerl/"), "the separately maintained ForgeRL service stays discoverable");
  assert.equal((html.match(/class="demo-row"/g) || []).length, 3);
  assert.match(html, /Three selected live demos/);
  assert.match(html, /aria-label="More live demos"/);
  assert.ok(html.includes('/demos/fraud-graph/#elliptic'));
  for (const retired of ["TrustQueryNet", "EuroSAT"]) {
    assert.ok(!html.includes(retired), `${retired} is not actively promoted`);
  }
  for (const asset of new Set(
    local.filter((href) => !href.startsWith("/demos/") && href !== "/cv/"),
  ))
    assert.ok((await stat(new URL(`.${asset}`, publicRoot))).size > 0, asset);
  const cvPage = await readFile(new URL("cv/index.html", publicRoot), "utf8");
  assert.ok(cvPage.includes('href="/Stelios_Zacharioudakis_CV.pdf"'));
  assert.doesNotMatch(cvPage, /Systems_CV\.pdf/);
  assert.ok((await stat(new URL("assets/cv-preview-jobright.jpg", publicRoot))).size > 0);
  for (const asset of [
    "Stelios_Zacharioudakis_CV.pdf",
    "documents/zacharioudakis-bsc-thesis-2026.pdf",
  ])
    assert.equal(
      (await readFile(new URL(asset, publicRoot))).subarray(0, 5).toString(),
      "%PDF-",
    );
});

test("research and product claims retain their scope instead of publication or safety claims", () => {
  assert.match(html, /ongoing, unpublished research/);
  assert.match(html, /no prospective scanner study or clinical validation/i);
  const coreIds = [...html.matchAll(/<article id="([^"]+)" class="case-study"/g)].map((m) => m[1]);
  assert.deepEqual(coreIds, ["asklepios", "forgerl", "inference-systems", "mta-scan", "mri"]);
  assert.match(html, /50 scenarios · 10 repository families/);
  assert.match(html, /The language models are not fine-tuned/);
  assert.match(html, /authored miniature repositories, not evidence of general repository repair or long-horizon autonomy/);
  assert.match(html, /no general policy advantage is claimed/i);
  assert.match(html, /constructed scenarios/);
  assert.match(html, /not official MTA incident ground truth/);
  assert.match(html, /A learned selector solved 17 of 24 tasks/);
  assert.match(html, /help after a failed check solved 19/);
  assert.match(html, /did not outperform random/);
  assert.match(html, /Head Engineer/);
  assert.match(html, /subsequent development/);
  assert.match(
    html,
    /single-VPS deployment is not a highly available infrastructure/,
  );
  assert.doesNotMatch(
    html,
    /expected June|fourth.year|four years|SOTA|revolutionary|\/papers\/|480.doctor|Stripe|iOS client/i,
  );
});

test("assets are self-hosted and interactions do not send analytics or contact data", () => {
  assert.doesNotMatch(html, /<script[^>]*src="https?:/);
  assert.doesNotMatch(
    html,
    /<link[^>]*rel="(?:stylesheet|preload)"[^>]*href="https?:/,
  );
  assert.doesNotMatch(
    script,
    /\bfetch\s*\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|document\.cookie/,
  );
  assert.doesNotMatch(html, /<form\b/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /--navy:\s*#0a192f/);
  assert.match(css, /--accent:\s*#64ffda/);
  assert.match(html, /class="skip-link" href="#content"/);
});

function menuFixture() {
  const handlers = new Map();
  const state = {
    expanded: "false",
    open: false,
    focused: false,
    enhanced: false,
    breakpoint: null,
  };
  const menu = {
    hidden: true,
    setAttribute: (key, value) => {
      if (key === "aria-expanded") state.expanded = value;
    },
    getAttribute: () => state.expanded,
    addEventListener: (type, callback) =>
      handlers.set(`menu:${type}`, callback),
    focus: () => {
      state.focused = true;
    },
  };
  const nav = {
    toggleAttribute: (_, open) => {
      state.open = open;
    },
    addEventListener: (type, callback) => handlers.set(`nav:${type}`, callback),
  };
  const document = {
    querySelector: () => menu,
    getElementById: () => nav,
    documentElement: {
      classList: {
        add: () => {
          state.enhanced = true;
        },
      },
    },
    addEventListener: (type, callback) =>
      handlers.set(`document:${type}`, callback),
  };
  vm.runInNewContext(script, {
    document,
    matchMedia: () => ({
      addEventListener: (_, callback) => {
        state.breakpoint = callback;
      },
    }),
  });
  return { menu, state, handlers };
}
test("mobile menu expands, Escape closes and restores focus, navigation closes it", () => {
  const { menu, state, handlers } = menuFixture();
  assert.equal(menu.hidden, false);
  assert.equal(state.enhanced, true);
  handlers.get("menu:click")();
  assert.equal(state.expanded, "true");
  assert.equal(state.open, true);
  handlers.get("document:keydown")({ key: "Escape" });
  assert.equal(state.open, false);
  assert.equal(state.focused, true);
  handlers.get("menu:click")();
  handlers.get("nav:click")({ target: { closest: () => ({}) } });
  assert.equal(state.expanded, "false");
});
test("crossing the desktop breakpoint clears stale mobile menu state", () => {
  const { state, handlers } = menuFixture();
  handlers.get("menu:click")();
  state.breakpoint();
  assert.equal(state.expanded, "false");
  assert.equal(state.open, false);
});
test("missing enhancement targets fail open and do not hide static navigation", () => {
  let hidden = false;
  vm.runInNewContext(script, {
    document: {
      querySelector: () => null,
      getElementById: () => null,
      documentElement: {
        classList: {
          add: () => {
            hidden = true;
          },
        },
      },
    },
  });
  assert.equal(hidden, false);
});

test("build versions CSS/JS by content and hashes the final HTML without changing source", async () => {
  const root = new URL("../", import.meta.url);
  const original = await readFile(new URL("index.html", publicRoot), "utf8");
  await promisify(execFile)(process.execPath, [
    fileURLToPath(new URL("scripts/build.mjs", root)),
  ]);
  const built = await readFile(new URL("dist/index.html", root), "utf8");
  for (const relative of ["assets/site.css", "assets/site.js"]) {
    const bytes = await readFile(new URL(`dist/${relative}`, root));
    const version = createHash("sha256")
      .update(bytes)
      .digest("hex")
      .slice(0, 12);
    assert.ok(
      built.includes(`"/${relative}?v=${version}"`),
      `${relative} requires content version`,
    );
  }
  const cvVersion = createHash("sha256")
    .update(await readFile(new URL("Stelios_Zacharioudakis_CV.pdf", publicRoot)))
    .digest("hex").slice(0, 12);
  const builtCV = await readFile(new URL("dist/cv/index.html", root), "utf8");
  for (const page of [built, builtCV]) {
    assert.ok(page.includes(`/Stelios_Zacharioudakis_CV.pdf?v=${cvVersion}`));
    assert.ok(!page.includes('href="/Stelios_Zacharioudakis_CV.pdf"'));
  }
  const preview = "assets/cv-preview-jobright.jpg";
  const previewVersion = createHash("sha256")
    .update(await readFile(new URL(preview, publicRoot)))
    .digest("hex").slice(0, 12);
  assert.ok(builtCV.includes(`content="https://stelioszach.com/${preview}?v=${previewVersion}"`));
  assert.ok(builtCV.includes(`src="/${preview}?v=${previewVersion}"`));
  assert.ok(builtCV.includes(`download href="/Stelios_Zacharioudakis_CV.pdf?v=${cvVersion}"`));
  const manifest = JSON.parse(
    await readFile(new URL("build-manifest.json", root), "utf8"),
  );
  assert.equal(
    manifest["index.html"],
    createHash("sha256").update(built).digest("hex"),
  );
  assert.equal(
    await readFile(new URL("index.html", publicRoot), "utf8"),
    original,
  );
});


test("primary branding uses the byte-exact original ICO, touch icon and embedded logo frame", async () => {
  const originals = {
    "favicon.ico": "658c0aee6f5fb450e14051f626f9f3f1b9e107ba51a767bbbe7ee89b5c52900c",
    "apple-touch-icon.png": "17f05e49a50010468ebf93b2ef38454ca1d8c3079bd6b15b5d5d6839e6bcbdc8",
    "assets/personal-logo.png": "1537a439d4dacf0aab2d2bff3ae34d1169440de6db9284d5c216105bf74db31d"
  };
  for (const [asset, expected] of Object.entries(originals)) {
    assert.equal(createHash("sha256").update(await readFile(new URL(asset, publicRoot))).digest("hex"), expected, asset);
  }
  assert.match(html, /rel="icon" href="\/favicon\.ico\?v=658c0aee6f5f"/);
  assert.match(html, /rel="apple-touch-icon" href="\/apple-touch-icon\.png\?v=17f05e49a500"/);
  assert.match(html, /class="personal-logo" src="\/assets\/personal-logo\.png\?v=1537a439d4da"/);
  assert.doesNotMatch(html, /href="\/assets\/favicon\.svg"/);
});

test("project history has eight reachable sections and dated source links", async () => {
  const page = await readFile(new URL("projects/index.html", publicRoot), "utf8");
  assert.ok(html.includes('href="/projects/"'));
  assert.ok((await readFile(new URL("sitemap.xml", publicRoot), "utf8")).includes("https://stelioszach.com/projects/"));
  const ids = [...page.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ["mta-scan","forgerl","decoding","deid","smt","trustquerynet","portfolio","profile"]) {
    assert.ok(ids.includes(id) && page.includes('href="#' + id + '"'), id);
  }
  for (const [, ref] of page.matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(ref), ref);
  for (const [, path] of page.matchAll(/(?:src|href)="(\/(?:assets|projects)\/[^"#?]+)/g)) {
    assert.ok((await stat(new URL("." + path, publicRoot))).size > 0);
  }
  const commits = [...page.matchAll(/\/commit\/([0-9a-f]{40})"/g)].map(m=>m[1]);
  assert.ok(new Set(commits).size >= 38);
});

test("Fourier manuscript and appendices keep a distinct submission status", async () => {
  const dir = "research/fourier-risk-curves/";
  const article = await readFile(new URL(dir + "index.html", publicRoot), "utf8");
  const note = html.match(/<aside id="fourier"[\s\S]*?<\/aside>/)?.[0] || "";
  assert.ok(note.includes("Submitted to JMLR") && note.includes('href="/' + dir + '"'));
  assert.match(article, /Submitted to the Journal of Machine Learning Research \(JMLR\)/);
  for (const author of ["Stylianos-Georgios Zacharioudakis", "Eleftherios Zacharioudakis"]) {
    assert.ok(article.includes(author) && note.includes(author));
  }
  assert.doesNotMatch(article + note, /accepted by|published in JMLR|self-improvement/i);
  for (const part of ["", "-appendix-1", "-appendix-2"]) {
    const name = "documents/fourier-risk-curves" + part + ".pdf";
    assert.ok(article.includes('href="/' + name + '"'));
    const bytes = await readFile(new URL(name, publicRoot));
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
    assert.equal(bytes.includes(Buffer.from("mailto:")), false);
  }
});

test("Appendix A exhibits eight errors for each parity, then zero and four", async () => {
  const fields = new Map();
  let terms = 1, change;
  const byId = id => {
    if (!fields.has(id)) fields.set(id, {replaceChildren(...cells) {this.cells = cells;}});
    return fields.get(id);
  };
  Object.assign(byId("budget"), {
    hidden: true,
    addEventListener(name, cb) { if (name === "change") change = cb; },
    querySelector() { return {value: String(terms)}; },
  });
  const code = await readFile(new URL("research/fourier-risk-curves/example.js", publicRoot), "utf8");
  vm.runInNewContext(code, {
    document: {getElementById: byId, createElement: () => ({})},
    window: {addEventListener() {}},
  });
  assert.equal(byId("budget").hidden, false);
  for (const [n, a, b] of [[1, 8, 8], [4, 0, 4], [1, 8, 8]]) {
    terms = n;
    change();
    for (const [id, expected] of [["grid-a", a], ["grid-b", b]]) {
      assert.equal(byId(id).cells.length, 32);
      assert.equal(byId(id).cells.filter(c => c.className === "error").length, expected);
    }
  }
});

test("public summaries distinguish the scopes of the current experiments", async () => {
  const timeline = await readFile(new URL("projects/index.html", publicRoot), "utf8");
  for (const page of [html, timeline]) {
    assert.match(page, /192 recorded answers/);
    assert.match(page, /288 generations in 144 pairs/);
    assert.match(page, /1,122 route-platform pairs on 23 lines/);
    assert.match(page, /214 (?:directional )?platforms on four lines/);
    assert.match(page, /361 synthetic documents from 70 withheld templates/);
    assert.match(page, /44\.60% to 53\.15%/);
    assert.match(page, /missed 293 labeled spans/);
    assert.match(page, /Submitted to JMLR/);
  }
  assert.match(html, /earlier pilot compared six policies across 162 episodes/);
  assert.match(html, /805,102 paired forecasts 15 minutes ahead/);
  assert.match(html, /40 of 96 pairs matched token for token/);
});

test("the portfolio and CV use the same profile links and current social preview", async () => {
  const cv = await readFile(new URL("cv/index.html", publicRoot), "utf8");
  for (const link of [
    "https://github.com/stelioszach03",
    "https://www.linkedin.com/in/stelios-zach/",
  ]) {
    assert.ok(html.includes(`href="${link}"`));
    assert.ok(cv.includes(`href="${link}"`));
  }
  const image = html.match(/property="og:image" content="https:\/\/stelioszach\.com(\/assets\/[^"]+)"/)?.[1];
  assert.ok(image && html.includes(`src="${image}"`));
  assert.ok((await stat(new URL("." + image, publicRoot))).size > 0);
});
