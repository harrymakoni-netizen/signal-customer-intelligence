// UI smoke test on the engineering-test dataset (Stage D): sign in, switch to synthetic_alt, visit every
// tab and the Data intake screen; fail on NaN / undefined / console errors; check the banner and the
// disabled Sell chip. Usage: node scripts/ui_smoke_synthetic.cjs <baseUrl> <username>  (password in SMOKE_PW)
const { chromium } = require("playwright");
(async () => {
  const [base, user] = process.argv.slice(2);
  const dataset = process.env.SMOKE_DATASET || "synthetic_alt";
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  const bad = async (where) => {
    const t = await p.locator("main").innerText();
    if (/\bNaN\b|\bundefined\b|Infinity/.test(t)) throw new Error(`NaN/undefined on ${where}`);
  };
  await p.goto(base);
  await p.getByLabel("Username").fill(user);
  await p.getByLabel("Password").fill(process.env.SMOKE_PW);
  await p.getByRole("button", { name: "Sign in" }).click();
  await p.getByTestId("user-menu").waitFor();
  // errors count from here: the 401 of the signed-out "who am I" check before login is expected
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await p.selectOption("select[aria-label=Dataset]", dataset);
  await p.getByTestId("engineering-banner").waitFor();
  await p.waitForTimeout(2000);
  await bad("Tab 1");
  await p.getByRole("tab", { name: /Rhythm/ }).click();
  await p.waitForTimeout(2500);
  await bad("Tab 2");
  await p.getByRole("tab", { name: /Next actions/ }).click();
  await p.waitForTimeout(2500);
  await bad("Tab 3");
  if (dataset === "synthetic_alt") {
    const sell = p.getByRole("button", { name: /Sell · Disabled: product data not supplied/ });
    if (!(await sell.isDisabled())) throw new Error("Sell chip not disabled");
    console.log("sell tooltip:", await sell.getAttribute("title"));
  }
  await p.locator("tbody tr").first().click();
  await p.getByText("Recommended action and decision trace").waitFor();
  const dr = await p.locator("[role=dialog]").innerText();
  if (/\bNaN\b|\bundefined\b/.test(dr)) throw new Error("NaN in drawer");
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Data intake" }).click();
  await p.getByTestId("intake-capabilities").waitFor();
  await bad("Data intake");
  console.log("intake status:", await p.getByTestId("intake-status").innerText());
  if (process.argv[4]) await p.screenshot({ path: process.argv[4], fullPage: false });
  for (const v of ["Weekly plan", "Win-back", "Pilot", "Decision log"]) {
    await p.getByRole("tab", { name: /Next actions/ }).click();
    await p.getByRole("tab", { name: v, exact: true }).click();
    await p.waitForTimeout(1500);
    await bad(v);
  }
  if (errs.length) throw new Error("console errors: " + errs.join(" | "));
  console.log(
    `UI SMOKE (${dataset}) PASSED: banner, 3 tabs, drawer, intake, Tab 3 sub-views; no NaN/undefined; no console errors`,
  );
  await b.close();
})().catch((e) => {
  console.error("UI SMOKE FAILED:", e.message);
  process.exit(1);
});
