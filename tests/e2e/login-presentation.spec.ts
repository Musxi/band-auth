import { test, expect } from "@playwright/test";

for (const width of [320, 390, 1440]) {
  for (const locale of ["zh-CN", "en-US"]) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`login ${width} ${locale} ${colorScheme}`, async ({ page }) => {
        await page.setViewportSize({width, height: width === 320 ? 568 : 900});
        await page.emulateMedia({colorScheme});
        await page.goto("/login?client_id=reference-rp&ui_locales=" + locale);
        const brand = "参考 RP（协议验收站点）";
        const action = locale === "en-US" ? "Sign in" : "登录";
        await expect(page.locator("h1")).toHaveText((locale === "en-US" ? "Sign in to " : "登录 ") + brand);
        await expect(page).toHaveTitle(action + " · " + brand);
        await expect(page.locator("h1 + p")).toHaveCount(0);
        const password = page.locator('input[autocomplete="current-password"]');
        const toggle = page.locator(".ba-pw-toggle");
        await expect(password).toBeVisible();
        await expect(toggle).toHaveAccessibleName(locale === "en-US" ? /password/i : /密码/);
        for (const size of [16,20,24,32]) {
          const rect = await password.boundingBox();
          const eye = await toggle.boundingBox();
          expect(rect!.x + rect!.width).toBeLessThanOrEqual(eye!.x);
          await password.evaluate((field, size) => {
            document.querySelector("pwm-field-icon")?.remove();
            const icon = document.createElement("pwm-field-icon");
            const r = field.getBoundingClientRect();
            Object.assign(icon.style, {position:"fixed",top:r.top+"px",left:r.right-size+"px",
              width:size+"px",height:size+"px",zIndex:"9999"});
            icon.onclick = () => icon.setAttribute("data-hit","yes");
            document.body.append(icon);
          }, size);
          const icon = page.locator("pwm-field-icon");
          await icon.click();
          await expect(icon).toHaveAttribute("data-hit","yes");
          await toggle.click();
          await expect(password).toHaveAttribute("type","text");
          await toggle.press("Space");
          await expect(password).toHaveAttribute("type","password");
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      });
    }
  }
}

test("wordmark, failed image, cross-brand target and localized copy", async ({ page }) => {
  let mode = "wordmark";
  await page.route("**/test-logo.svg", route => mode === "broken" ? route.abort() :
    route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="140" height="44"><text y="28">Acme</text></svg>'}));
  await page.route("**/login?*", async route => {
    const response = await route.fetch();
    const html = await response.text();
    const body = html.replace(/(<script id="__BAND_AUTH_BOOTSTRAP__" type="application\/json">)(.*?)(<\/script>)/s,
      (_, start, json, end) => {
        const payload = JSON.parse(json);
        const target = mode === "cross" ? "Atlas" : "Acme";
        payload.loginMethods.siteName = target;
        payload.branding.client.displayName = target;
        Object.assign(payload.branding.branding, {
          brandName: "Acme", logoType:"wordmark", logoUrl:new URL("/test-logo.svg",route.request().url()).href,
          localizedCopy: mode === "cross" ? {"en-US":{loginTitle:"Welcome",loginSubtitle:"Work account"}} : {},
        });
        return start + JSON.stringify(payload) + end;
      });
    await route.fulfill({response,body});
  });
  for (mode of ["wordmark","broken","cross"]) {
    await page.goto("/login?client_id=reference-rp&ui_locales=en-US");
    await expect(page.locator("h1")).toHaveText(mode === "cross" ? "Welcome" :
      mode === "broken" ? "Sign in to Acme" : "Sign in");
    if (mode === "cross") {
      await expect(page.getByText("Work account")).toBeVisible();
      await expect(page.getByText("Continue to Atlas after signing in")).toBeVisible();
    } else {
      await expect(page.locator("h1 + p")).toHaveCount(0);
      await expect(page).toHaveTitle("Sign in · Acme");
    }
    if (mode === "broken") await expect(page.locator("main img")).toHaveCount(0);
  }
});
