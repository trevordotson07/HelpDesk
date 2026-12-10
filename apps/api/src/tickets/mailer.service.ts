import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import nodemailer, { type Transporter } from "nodemailer";

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
}

export interface SmtpConfiguration {
  host: string;
  port: number;
  secure: boolean;
  username?: string;
  password?: string;
  from: string;
  replyTo?: string;
}

export function readSmtpConfiguration(environment: NodeJS.ProcessEnv = process.env): SmtpConfiguration | null {
  const host = environment.SMTP_HOST?.trim();
  if (!host) return null;

  const port = Number(environment.SMTP_PORT ?? "587");
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("SMTP_PORT must be an integer from 1 to 65535.");
  }

  const secureValue = environment.SMTP_SECURE?.trim().toLowerCase();
  const secure = secureValue === undefined || secureValue === ""
    ? port === 465
    : parseBoolean(secureValue, "SMTP_SECURE");
  const username = environment.SMTP_USERNAME?.trim();
  const password = environment.SMTP_PASSWORD;
  const replyTo = environment.SMTP_REPLY_TO?.trim();
  if (replyTo && (replyTo.length > 320 || !/^[^\s<>@,]+@[^\s<>@,]+$/.test(replyTo))) {
    throw new Error("SMTP_REPLY_TO must be a single email address.");
  }
  if ((username && !password) || (!username && password)) {
    throw new Error("Set both SMTP_USERNAME and SMTP_PASSWORD, or leave both empty.");
  }

  return {
    host,
    port,
    secure,
    ...(username ? { username, password } : {}),
    from: environment.SMTP_FROM?.trim() || "HelpDesk <no-reply@localhost>",
    ...(replyTo ? { replyTo } : {}),
  };
}

@Injectable()
export class MailerService implements OnModuleDestroy {
  private readonly transport: Transporter | null;
  private readonly from: string;
  private readonly replyTo?: string;

  constructor() {
    const configuration = readSmtpConfiguration();
    this.from = configuration?.from ?? "HelpDesk <no-reply@localhost>";
    this.replyTo = configuration?.replyTo;
    this.transport = configuration
      ? nodemailer.createTransport({
          host: configuration.host,
          port: configuration.port,
          secure: configuration.secure,
          ...(configuration.username && configuration.password
            ? { auth: { user: configuration.username, pass: configuration.password } }
            : {}),
          connectionTimeout: 5_000,
          greetingTimeout: 5_000,
          socketTimeout: 10_000,
        })
      : null;
  }

  get isConfigured(): boolean {
    return this.transport !== null;
  }

  async send(message: OutgoingEmail): Promise<void> {
    if (!this.transport) return;
    await this.transport.sendMail({ from: this.from, ...(this.replyTo ? { replyTo: this.replyTo } : {}), ...message });
  }

  onModuleDestroy(): void {
    this.transport?.close();
  }
}

function parseBoolean(value: string, name: string): boolean {
  if (["true", "1", "yes", "on"].includes(value)) return true;
  if (["false", "0", "no", "off"].includes(value)) return false;
  throw new Error(`${name} must be true or false.`);
}
