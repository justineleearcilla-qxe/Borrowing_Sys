import nodemailer from 'nodemailer'
import { env } from '../config/env'

const transporter = env.SMTP_HOST
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    })
  : null

export type VerificationMailMode = 'smtp' | 'console' | 'unavailable'

export function getVerificationMailMode(): VerificationMailMode {
  if (transporter) return 'smtp'
  return env.NODE_ENV === 'production' ? 'unavailable' : 'console'
}

export async function sendVerificationMail(
  to: string,
  subject: string,
  text: string,
): Promise<void> {
  if (!transporter) {
    if (env.NODE_ENV === 'production') {
      throw new Error('SMTP is not configured for production email verification')
    }
    console.info(`[mail:console] to=${to} subject="${subject}"\n${text}\n`)
    return
  }

  await transporter.sendMail({ from: env.MAIL_FROM, to, subject, text })
}

export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  if (!transporter) {
    console.log(`[mail:console] to=${to} subject="${subject}"\n${text}\n`)
    return
  }
  try {
    await transporter.sendMail({ from: env.MAIL_FROM, to, subject, text })
  } catch (e) {
    console.error('[mail:error] failed to send email', e)
  }
}
