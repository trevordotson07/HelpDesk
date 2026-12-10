import { maxAttachmentBytes, maxAttachmentsPerUpload } from "./tickets/attachment.config.js";
import "reflect-metadata";
import { RequestMethod } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.js";
import { configuredOidcProviders } from "./auth/oidc-config.js";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.useBodyParser("json", { limit: Math.ceil(maxAttachmentBytes * maxAttachmentsPerUpload * 4 / 3) + 1024 * 1024, type: (request: { url?: string }) => request.url?.split("?")[0] === "/api/integrations/inbound-email" });
  app.useBodyParser("json", { limit: "1mb" });
  app.useBodyParser("urlencoded", { extended: true, limit: "64kb" });
  app.setGlobalPrefix("api");
  const trustedOrigins = (process.env.TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCsrfProtection({
    trustedOrigins,
    exclude: [
      ...(process.env.INBOUND_EMAIL_SECRET ? [{ path: "integrations/inbound-email", method: RequestMethod.POST }] : []),
      ...(configuredOidcProviders().includes("apple") ? [{ path: "auth/oidc/apple/callback", method: RequestMethod.POST }] : []),
    ],
  });
  const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
    app.getHttpAdapter().getInstance().set("trust proxy", trustProxyHops);
  }
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);

  await app.listen(port, "0.0.0.0");
}

void bootstrap();
