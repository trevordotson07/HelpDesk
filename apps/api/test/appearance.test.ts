import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import { AuthController } from "../src/auth/auth.controller.js";
import type { DatabaseService } from "../src/database/database.service.js";
import { AppearanceService } from "../src/appearance/appearance.service.js";
import { parseOrganizationBranding } from "../src/appearance/appearance.validation.js";

const admin: AuthUser = {
  id: "admin-id",
  email: "admin@example.test",
  displayName: "Admin",
  roles: ["admin"],
  teamIds: [],
};

const brandingInput = {
  name: "Northstar Support",
  logoUrl: "/assets/northstar.svg",
  brandColor: "#58BCE8",
  defaultTheme: "dark",
};

test("organization branding validation accepts a local logo and normalizes accent color", () => {
  assert.deepEqual(parseOrganizationBranding(brandingInput), {
    ...brandingInput,
    brandColor: "#58bce8",
  });
  assert.equal(parseOrganizationBranding({ ...brandingInput, logoUrl: "" }).logoUrl, null);
  assert.throws(() => parseOrganizationBranding({ ...brandingInput, logoUrl: "javascript:alert(1)" }), /logo URL/i);
  assert.throws(() => parseOrganizationBranding({ ...brandingInput, brandColor: "white" }), /six-digit hex/i);
  assert.throws(() => parseOrganizationBranding({ ...brandingInput, defaultTheme: "system" }), /theme default/i);
});

test("organization branding accepts compressed image data URLs within the upload limit", () => {
  const compressedLogo = `data:image/png;base64,${Buffer.alloc(60 * 1024, 1).toString("base64")}`;
  assert.ok(compressedLogo.length > 500);
  assert.equal(parseOrganizationBranding({ ...brandingInput, logoUrl: compressedLogo }).logoUrl, compressedLogo);

  const oversizedLogo = `data:image/webp;base64,${Buffer.alloc(66 * 1024, 1).toString("base64")}`;
  assert.throws(() => parseOrganizationBranding({ ...brandingInput, logoUrl: oversizedLogo }), /65 KiB or smaller/i);
});

test("branding update writes existing organization columns and preserves unrelated settings", async () => {
  const queries: { sql: string; values: unknown[] }[] = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      return { rows: [{ name: "Northstar Support", logo_url: "/assets/northstar.svg", brand_color: "#58bce8", default_theme: "dark" }] };
    },
  } as unknown as DatabaseService;
  const result = await new AppearanceService(database).updateBranding(admin, brandingInput);

  assert.deepEqual(result, { name: "Northstar Support", logoUrl: "/assets/northstar.svg", brandColor: "#58bce8", defaultTheme: "dark" });
  assert.match(queries[0]?.sql ?? "", /settings = settings \|\| jsonb_build_object\('defaultTheme'/);
  assert.deepEqual(queries[0]?.values, ["Northstar Support", "/assets/northstar.svg", "#58bce8", "dark"]);
});

test("only organization admins can update public branding", async () => {
  let queryCount = 0;
  const database = { query: async () => { queryCount += 1; return { rows: [] }; } } as unknown as DatabaseService;
  const requester: AuthUser = { ...admin, roles: ["requester"] };

  await assert.rejects(new AppearanceService(database).updateBranding(requester, brandingInput), ForbiddenException);
  assert.equal(queryCount, 0);
});

test("users can store their own theme preference as organization default, device, light, or dark", async () => {
  const saved: unknown[] = [];
  const auth = {
    updateThemePreference: async (userId: string, preference: string) => { saved.push(userId, preference); },
  };
  const controller = new AuthController(auth as never, {} as never);
  const response = await controller.updateThemePreference({ ...admin, roles: ["requester"] }, { themePreference: "light" });
  const deviceResponse = await controller.updateThemePreference({ ...admin, roles: ["requester"] }, { themePreference: "device" });

  assert.deepEqual(response, { themePreference: "light" });
  assert.deepEqual(deviceResponse, { themePreference: "device" });
  assert.deepEqual(saved, ["admin-id", "light", "admin-id", "device"]);
  await assert.rejects(controller.updateThemePreference(admin, { themePreference: "system" }));
});
