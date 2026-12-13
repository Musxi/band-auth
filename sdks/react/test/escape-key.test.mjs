import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const pkgRoot = dirname(dirname(fileURLToPath(import.meta.url)));

test("Escape handlers honor Radix dismissal and close only the topmost SDK layer", () => {
  const modalSrc = readFileSync(join(pkgRoot, "src", "auth", "sign-in-modal.tsx"), "utf8");
  const switcherSrc = readFileSync(
    join(pkgRoot, "src", "organization", "organization-switcher.tsx"),
    "utf8",
  );

  assert.match(
    modalSrc,
    /if \(e\.key === "Escape"\) \{\s*if \(e\.defaultPrevented\) return;\s*e\.preventDefault\(\);\s*close\(\);/,
    "SignInModal must defer when a higher Radix DismissableLayer already handled Escape",
  );
  assert.match(
    switcherSrc,
    /if \(event\.key !== "Escape" \|\| event\.defaultPrevented\) return;\s*event\.preventDefault\(\);\s*setMenuOpen\(false\);/,
    "OrganizationSwitcher must defer to Radix and prevent its Escape from closing the modal behind it",
  );
});
