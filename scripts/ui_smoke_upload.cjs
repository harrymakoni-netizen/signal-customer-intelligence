// UI smoke test of the D2 upload wizard (all 5 steps) on a small CSV fixture.
// Usage: SMOKE_PW=... node scripts/ui_smoke_upload.cjs <baseUrl> <supervisor-username> <transactions.csv> <customers.csv>
const { chromium } = require("playwright");
(async () => {
  const [base, user, tx, cu] = process.argv.slice(2);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  await p.goto(base);
  await p.getByLabel("Username").fill(user);
  await p.getByLabel("Password").fill(process.env.SMOKE_PW);
  await p.getByRole("button", { name: "Sign in" }).click();
  await p.getByTestId("user-menu").waitFor();
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await p.getByRole("button", { name: "Upload dataset" }).click();
  const name = "smoke_" + Date.now().toString(36);
  await p.getByPlaceholder("e.g. branch_pilot").fill(name);
  await p.getByLabel("Transactions file").setInputFiles(tx);
  await p.getByLabel("Customer file").setInputFiles(cu);
  await p.getByRole("button", { name: "Upload and profile" }).click();
  await p.getByText("2 · Map columns").waitFor({ timeout: 60000 });
  console.log(
    "step 2: date format",
    await p.locator("input.font-mono").first().inputValue(),
    "| discard:",
    await p.getByTestId("discard-list").innerText(),
  );
  await p.getByRole("button", { name: "Next: map codes" }).click();
  for (const v of ["CARD", "BILL", "CASHIN"])
    await p
      .locator("fieldset", { hasText: "Customer-initiated activity" })
      .getByLabel(new RegExp("^" + v))
      .check();
  await p.locator("fieldset", { hasText: "Bank-initiated" }).getByLabel(/^FEE/).check();
  await p
    .locator("fieldset", { hasText: /^Completed/ })
    .getByLabel(/^OK/)
    .check();
  await p.locator("fieldset", { hasText: "KYC passes" }).getByLabel(/^Y/).check();
  await p.locator("fieldset", { hasText: "Account status passes" }).getByLabel(/^Open/).check();
  await p
    .locator("fieldset", { hasText: "Restricted" })
    .getByLabel(/^Frozen/)
    .check();
  await p.getByRole("button", { name: "Next: validate" }).click();
  await p.getByText("4 · Validate").waitFor();
  await p.getByRole("button", { name: /^Validate \(delete raw/ }).click();
  await p.getByTestId("upload-validation").waitFor({ timeout: 120000 });
  console.log(
    "step 4:",
    (await p.getByTestId("upload-validation").innerText()).split("\n").slice(0, 2).join(" | "),
  );
  await p.getByRole("button", { name: "Next: build" }).click();
  await p.getByRole("button", { name: "Start build" }).click();
  await p.getByRole("button", { name: /^Open Uploaded:/ }).waitFor({ timeout: 300000 });
  await p.getByRole("button", { name: /^Open Uploaded:/ }).click();
  await p.getByTestId("uploaded-banner").waitFor();
  await p.waitForTimeout(2000);
  const scope = await p.getByTestId("scope-line").innerText();
  console.log("opened:", scope);
  if (!scope.startsWith("up_" + name)) throw new Error("dataset not opened");
  if (errs.length) throw new Error("console errors: " + errs.join(" | "));
  console.log("UI SMOKE (upload wizard) PASSED");
  await b.close();
})().catch((e) => {
  console.error("UI SMOKE FAILED:", e.message);
  process.exit(1);
});
