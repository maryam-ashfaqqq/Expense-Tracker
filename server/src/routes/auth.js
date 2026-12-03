import bcrypt from 'bcryptjs'
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto'
import { Router } from 'express'
import { QueryTypes } from 'sequelize'
import { sequelize } from '../config/db.js'
import { asyncRoute, httpError } from '../lib/http.js'
import { seedDefaultBudgets } from '../lib/ledgerData.js'
import { sendPasswordResetEmail } from '../lib/mail.js'
import { serializeUser } from '../lib/serialize.js'
import { cleanText } from '../lib/validate.js'
import { authRequired, signToken } from '../middleware/auth.js'
import { PasswordReset, User } from '../models/index.js'

const router = Router()

function readEmail(value) {
  const email = String(value ?? '').trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) {
    throw httpError(400, 'Enter a valid email address.')
  }
  return email
}

function readPassword(value) {
  const password = String(value ?? '')
  if (password.length < 6) throw httpError(400, 'Use a password of at least 6 characters.')
  if (password.length > 72) throw httpError(400, 'Use a password of 72 characters or fewer.')
  return password
}

function readCode(value) {
  const code = String(value ?? '').replace(/\s+/g, '')
  if (!/^\d{6}$/.test(code)) throw httpError(400, 'Enter the 6-digit code.')
  return code
}

function sameCode(left, right) {
  const a = createHash('sha256').update(String(left)).digest()
  const b = createHash('sha256').update(String(right)).digest()
  return timingSafeEqual(a, b)
}

function guarded(handler) {
  return async (req, res) => {
    try {
      await handler(req, res)
    } catch (error) {
      if (res.headersSent) return
      const status = error.status || 503
      if (status >= 500) console.error(error)
      const message = error.status && error.status < 500
        ? error.message
        : error.expose && error.message
          ? error.message
          : 'Could not reset the password. Please try again.'
      res.status(status).json({ success: false, message })
    }
  }
}

async function latestReset(email) {
  const rows = await sequelize.query(
    `SELECT id, email, code, expires_at > NOW() AS active
     FROM password_resets
     WHERE email = :email
     ORDER BY id DESC
     LIMIT 1`,
    { replacements: { email }, type: QueryTypes.SELECT },
  )
  return rows[0] || null
}

router.post(
  '/signup',
  asyncRoute(async (req, res) => {
    const name = cleanText(req.body?.name)
    const email = readEmail(req.body?.email)
    const password = readPassword(req.body?.password)
    if (name.length < 2) throw httpError(400, 'Enter the name you want on the ledger.')
    if (name.length > 60) throw httpError(400, 'Keep your name under 60 characters.')

    const existing = await User.findOne({ where: { email } })
    if (existing) throw httpError(409, 'An account with that email already exists.')

    const user = await sequelize.transaction(async (transaction) => {
      const created = await User.create(
        { name, email, password: await bcrypt.hash(password, 10) },
        { transaction },
      )
      await seedDefaultBudgets(created.id, transaction)
      return created
    })

    res.status(201).json({ token: signToken(user), user: serializeUser(user) })
  }),
)

router.post(
  '/login',
  asyncRoute(async (req, res) => {
    const email = readEmail(req.body?.email)
    const password = String(req.body?.password ?? '')
    if (!password) throw httpError(400, 'Enter your password.')

    const user = await User.findOne({ where: { email } })
    const match = user ? await bcrypt.compare(password, user.password) : false
    if (!user || !match) throw httpError(401, 'Email or password is incorrect.')

    res.json({ token: signToken(user), user: serializeUser(user) })
  }),
)

router.get(
  '/me',
  authRequired,
  asyncRoute(async (req, res) => {
    const user = await User.findByPk(req.userId)
    if (!user) throw httpError(401, 'Your session has expired. Sign in again.')
    res.json({ user: serializeUser(user) })
  }),
)

router.post(
  '/forgot-password',
  guarded(async (req, res) => {
    const email = readEmail(req.body?.email)
    const user = await User.findOne({ where: { email } })
    if (!user) throw httpError(404, 'No account found for that email.')

    const code = String(randomInt(0, 1000000)).padStart(6, '0')
    await sendPasswordResetEmail({ to: email, code })

    await PasswordReset.destroy({ where: { email } })
    await sequelize.query(
      `INSERT INTO password_resets (email, code, expires_at, created_at)
       VALUES (:email, :code, DATE_ADD(NOW(), INTERVAL 30 SECOND), NOW())`,
      { replacements: { email, code } },
    )

    const rows = await sequelize.query(
      `SELECT GREATEST(TIMESTAMPDIFF(SECOND, NOW(), expires_at), 0) AS secondsLeft
       FROM password_resets
       WHERE email = :email
       ORDER BY id DESC
       LIMIT 1`,
      { replacements: { email }, type: QueryTypes.SELECT },
    )
    const expiresIn = Number(rows[0]?.secondsLeft ?? 30)
    res.json({ message: 'Code sent. Check your email.', expiresIn })
  }),
)

router.post(
  '/verify-reset-code',
  guarded(async (req, res) => {
    const email = readEmail(req.body?.email)
    const code = readCode(req.body?.code)
    const row = await latestReset(email)

    if (!row) throw httpError(400, 'Invalid code')
    const stillActive = row.active === true || row.active === 1 || row.active === '1' || row.active === 1n
      || (Buffer.isBuffer(row.active) && row.active[0] === 1)
    if (!stillActive) {
      await PasswordReset.destroy({ where: { id: row.id } })
      throw httpError(400, 'Code expired, please request new code')
    }
    if (!sameCode(row.code, code)) throw httpError(400, 'Invalid code')

    const resetToken = randomBytes(32).toString('hex')
    await sequelize.query(
      `UPDATE password_resets
       SET reset_token = :resetToken,
           reset_token_expires_at = DATE_ADD(NOW(), INTERVAL 10 MINUTE)
       WHERE id = :id`,
      { replacements: { resetToken, id: row.id } },
    )
    res.json({ resetToken })
  }),
)

router.post(
  '/reset-password',
  guarded(async (req, res) => {
    const resetToken = String(req.body?.resetToken ?? '')
    if (!/^[a-f0-9]{64}$/.test(resetToken)) throw httpError(400, 'Request a new code and try again.')
    const password = readPassword(req.body?.password)

    const rows = await sequelize.query(
      `SELECT id, email
       FROM password_resets
       WHERE reset_token = :resetToken
         AND reset_token_expires_at > NOW()
       LIMIT 1`,
      { replacements: { resetToken }, type: QueryTypes.SELECT },
    )
    const row = rows[0]
    if (!row) throw httpError(400, 'This reset session has expired. Request a new code.')

    const user = await User.findOne({ where: { email: row.email } })
    if (!user) {
      await PasswordReset.destroy({ where: { email: row.email } })
      throw httpError(400, 'No account found for that email.')
    }

    await sequelize.transaction(async (transaction) => {
      user.password = await bcrypt.hash(password, 10)
      await user.save({ transaction })
      await PasswordReset.destroy({ where: { email: row.email }, transaction })
    })

    res.json({ message: 'Password changed successfully' })
  }),
)

export default router
