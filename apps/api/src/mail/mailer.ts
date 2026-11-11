import nodemailer, { type Transporter } from 'nodemailer';
import type { AppConfig } from '../config.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Ex. fișierul de calendar (.ics). Nu se păstrează pentru retrimiteri. */
  attachments?: Array<{ filename: string; content: string; contentType: string }>;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** SMTP: Mailpit în dezvoltare; furnizorul de email ales înainte de pilot în producție. */
export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;
  private readonly from: string;

  constructor(config: AppConfig) {
    const { mail } = config;
    this.transport = nodemailer.createTransport({
      host: mail.host,
      port: mail.port,
      secure: mail.secure,
      auth: mail.user ? { user: mail.user, pass: mail.password ?? '' } : undefined,
    });
    // Numele expeditorului vine din configurare (PRODUCT_NAME), nu e scris în cod.
    this.from = `"${config.productName.replace(/"/g, '')}" <${mail.fromAddress}>`;
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...message });
  }
}

/** Pentru testele automate: emailurile rămân în memorie, ca testele să le poată citi. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  /** Dacă e setat, trimiterea eșuează (pentru testarea erorilor). */
  failWith: Error | null = null;

  async send(message: MailMessage): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.sent.push(message);
  }

  lastTo(to: string): MailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === to);
  }
}
