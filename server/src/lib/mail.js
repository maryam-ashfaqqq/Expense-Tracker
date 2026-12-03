import nodemailer from 'nodemailer'
import { httpError } from './http.js'

const CODE_TTL_SECONDS = 30

function mailAccount() {
  const user = String(process.env.EMAIL_USER || process.env.SMTP_USER || '').trim()
  const pass = String(process.env.EMAIL_PASS || process.env.SMTP_PASS || '').replace(/\s+/g, '')
  return { user, pass }
}

function smtpSecure(port) {
  const setting = String(process.env.SMTP_SECURE ?? '').trim().toLowerCase()
  if (setting === 'true') return true
  if (setting === 'false') return false
  return port === 465
}

export function describeMailError(error) {
  const code = String(error?.code || '')
  const detail = `${error?.response || ''} ${error?.message || ''}`
  if (code === 'EAUTH' || /invalid login|username and password not accepted|badcredentials|application-specific password/i.test(detail)) {
    return 'Gmail rejected the login. EMAIL_PASS must be a Gmail App Password, not your normal Gmail password.'
  }
  if (code === 'ESOCKET' || code === 'ETIMEDOUT' || code === 'ECONNECTION' || code === 'EDNS' || code === 'ECONNREFUSED') {
    return 'Could not reach Gmail. Check your connection and try again.'
  }
  return 'Could not send the reset email. Check EMAIL_USER and EMAIL_PASS in server/.env, then try again.'
}

export async function sendPasswordResetEmail({ to, code }) {
  const { user, pass } = mailAccount()
  if (!user || !pass) {
    console.error('EMAIL_USER or EMAIL_PASS is missing in server/.env')
    const error = httpError(400, 'Email service not configured, please add EMAIL_USER and EMAIL_PASS in .env')
    error.expose = true
    throw error
  }

  const host = process.env.SMTP_HOST || 'smtp.gmail.com'
  const port = Number(process.env.SMTP_PORT || 587)
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: smtpSecure(port),
    auth: { user, pass },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 15000,
  })

  const text = [
    `Your password reset code is ${code}`,
    '',
    `This code will expire in ${CODE_TTL_SECONDS} seconds.`,
    '',
    'If you did not request this, ignore this email.',
  ].join('\n')

  const html = `<div style="font-family:Georgia,serif;color:#1f302a;max-width:480px;margin:0 auto;padding:24px;">
  <p style="margin:0;font-size:13px;letter-spacing:0.22em;text-transform:uppercase;color:#8a6a2e;">Aurum</p>
  <p style="margin:18px 0 0;font-size:22px;">Your password reset code</p>
  <p style="margin:18px 0;font-size:42px;font-weight:700;letter-spacing:0.28em;">${code}</p>
  <p style="margin:0;font-size:16px;">This code will expire in ${CODE_TTL_SECONDS} seconds.</p>
  <p style="margin:16px 0 0;font-size:14px;color:#5c6b64;">If you did not request this, ignore this email.</p>
</div>`

  try {
    await transporter.sendMail({
      from: `"Aurum" <${user}>`,
      to,
      subject: 'Aurum - Your Password Reset Code',
      text,
      html,
    })
  } catch (error) {
    console.error('Password reset email failed:', error?.message || error)
    const wrapped = httpError(400, describeMailError(error))
    wrapped.expose = true
    throw wrapped
  }
}
