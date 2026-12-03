import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { btnGhost, btnGold, field, label } from '../lib/ui.js'

function clock(seconds) {
  const safe = Math.max(0, seconds)
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`
}

function emptyDigits() {
  return ['', '', '', '', '', '']
}

export function ForgotPassword({ initialEmail = '', onBack, onSuccess }) {
  const [step, setStep] = useState('email')
  const [email, setEmail] = useState(initialEmail)
  const [digits, setDigits] = useState(emptyDigits)
  const [remaining, setRemaining] = useState(30)
  const [expired, setExpired] = useState(false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [resetToken, setResetToken] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const inputs = useRef([])

  useEffect(() => {
    if (step !== 'code' || expired) return undefined
    const id = setInterval(() => {
      setRemaining((value) => {
        if (value <= 1) {
          setExpired(true)
          setError('Code expired, please request new code')
          return 0
        }
        return value - 1
      })
    }, 1000)
    return () => clearInterval(id)
  }, [step, expired])

  async function sendCode(event) {
    event?.preventDefault()
    const cleanEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address.')
      return
    }
    setPending(true)
    setError('')
    try {
      const data = await api('/api/auth/forgot-password', {
        method: 'POST',
        auth: false,
        body: { email: cleanEmail },
      })
      setEmail(cleanEmail)
      setDigits(emptyDigits())
      setExpired(false)
      setRemaining(Number(data.expiresIn) > 0 ? Number(data.expiresIn) : 30)
      setStep('code')
    } catch (err) {
      setError(err.message || 'Could not send the code.')
    } finally {
      setPending(false)
    }
  }

  function applyDigits(next, focusIndex) {
    setDigits(next)
    setError('')
    const target = inputs.current[focusIndex]
    if (target) target.focus()
  }

  function typeDigit(index, value) {
    const chars = value.replace(/\D/g, '')
    if (!chars) {
      setDigits((current) => {
        const next = [...current]
        next[index] = ''
        return next
      })
      setError('')
      return
    }
    if (chars.length > 1) {
      const next = emptyDigits()
      chars.slice(0, 6).split('').forEach((char, offset) => {
        next[offset] = char
      })
      applyDigits(next, Math.min(chars.length, 5))
      return
    }
    setDigits((current) => {
      const next = [...current]
      next[index] = chars
      return next
    })
    setError('')
    if (index < 5) inputs.current[index + 1]?.focus()
  }

  function onDigitKey(index, event) {
    if (event.key === 'Backspace' && !digits[index] && index > 0) {
      inputs.current[index - 1]?.focus()
    }
  }

  function pasteCode(event) {
    const text = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6)
    if (!text) return
    event.preventDefault()
    const next = emptyDigits()
    text.split('').forEach((char, index) => {
      next[index] = char
    })
    applyDigits(next, Math.min(text.length, 5))
  }

  async function verifyCode(event) {
    event.preventDefault()
    const code = digits.join('')
    if (expired || remaining <= 0) {
      setExpired(true)
      setError('Code expired, please request new code')
      return
    }
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code.')
      return
    }
    setPending(true)
    try {
      const data = await api('/api/auth/verify-reset-code', {
        method: 'POST',
        auth: false,
        body: { email, code },
      })
      setResetToken(data.resetToken)
      setError('')
      setStep('password')
    } catch (err) {
      const message = err.message || 'Invalid code'
      setError(message)
      if (/expired/i.test(message)) setExpired(true)
    } finally {
      setPending(false)
    }
  }

  async function resetPassword(event) {
    event.preventDefault()
    if (password.length < 6) {
      setError('Use a password of at least 6 characters.')
      return
    }
    if (password.length > 72) {
      setError('Use a password of 72 characters or fewer.')
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setPending(true)
    try {
      const data = await api('/api/auth/reset-password', {
        method: 'POST',
        auth: false,
        body: { resetToken, password },
      })
      onSuccess(data.message || 'Password changed successfully')
    } catch (err) {
      setError(err.message || 'Could not reset the password.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="w-full max-w-md">
      <p className={label}>Account recovery</p>
      <h2 className="mt-3 font-serif text-4xl text-midnight dark:text-ivory">
        {step === 'password' ? 'Set a new password' : 'Forgot Password?'}
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-midnight/60 dark:text-ivory/60">
        {step === 'email'
          ? 'Enter your email, we will send you a 6-digit code'
          : step === 'code'
            ? `Enter the 6-digit code sent to ${email}.`
            : 'Choose a new password for this ledger.'}
      </p>

      {step === 'email' ? (
        <form onSubmit={sendCode} className="mt-8" noValidate>
          <label className="block" htmlFor="reset-email">
            <span className="mb-2 block text-sm font-medium">Email</span>
            <input
              id="reset-email"
              className={field}
              type="email"
              value={email}
              autoFocus
              autoComplete="email"
              placeholder="you@email.com"
              onChange={(event) => {
                setEmail(event.target.value)
                setError('')
              }}
            />
          </label>
          {error ? <p className="mt-2 text-sm text-expense">{error}</p> : null}
          <button className={`${btnGold} mt-6 w-full py-3`} type="submit" disabled={pending}>
            {pending ? 'Please wait' : 'Send Code'}
          </button>
        </form>
      ) : null}

      {step === 'code' ? (
        <form onSubmit={verifyCode} className="mt-8" noValidate>
          <div className="grid grid-cols-6 gap-2" onPaste={pasteCode}>
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(node) => {
                  inputs.current[index] = node
                }}
                className={`${field} h-12 px-0 text-center text-lg font-semibold tabular-nums sm:h-14`}
                inputMode="numeric"
                autoComplete={index === 0 ? 'one-time-code' : 'off'}
                aria-label={`Digit ${index + 1}`}
                maxLength={index === 0 ? 6 : 1}
                value={digit}
                autoFocus={index === 0}
                onChange={(event) => typeDigit(index, event.target.value)}
                onKeyDown={(event) => onDigitKey(index, event)}
              />
            ))}
          </div>
          <p
            className={`mt-5 text-center text-sm font-semibold tabular-nums ${expired ? 'text-expense' : 'text-gold-deep dark:text-gold'}`}
            role="timer"
            aria-live="polite"
          >
            {expired ? 'Code expired, please request new code' : `Code expires in ${clock(remaining)}`}
          </p>
          {error && !expired ? <p className="mt-2 text-center text-sm text-expense">{error}</p> : null}
          <button className={`${btnGold} mt-6 w-full py-3`} type="submit" disabled={pending || expired}>
            {pending ? 'Please wait' : 'Verify Code'}
          </button>
          <button className={`${btnGhost} mt-3 w-full`} type="button" disabled={pending || remaining > 0} onClick={sendCode}>
            {remaining > 0 ? `Resend Code in ${clock(remaining)}` : 'Resend Code'}
          </button>
        </form>
      ) : null}

      {step === 'password' ? (
        <form onSubmit={resetPassword} className="mt-8" noValidate>
          <input type="text" name="username" autoComplete="username" style={{ display: 'none' }} />
          <label className="block" htmlFor="reset-password">
            <span className="mb-2 block text-sm font-medium">New Password</span>
            <input
              id="reset-password"
              className={field}
              type="password"
              value={password}
              autoFocus
              autoComplete="new-password"
              placeholder="At least 6 characters"
              onChange={(event) => {
                setPassword(event.target.value)
                setError('')
              }}
            />
          </label>
          <label className="mt-4 block" htmlFor="reset-confirm">
            <span className="mb-2 block text-sm font-medium">Confirm New Password</span>
            <input
              id="reset-confirm"
              className={field}
              type="password"
              value={confirm}
              autoComplete="new-password"
              placeholder="Repeat the new password"
              onChange={(event) => {
                setConfirm(event.target.value)
                setError('')
              }}
            />
          </label>
          {error ? <p className="mt-2 text-sm text-expense">{error}</p> : null}
          <button className={`${btnGold} mt-6 w-full py-3`} type="submit" disabled={pending}>
            {pending ? 'Please wait' : 'Reset Password'}
          </button>
        </form>
      ) : null}

      <button type="button" className="mt-4 text-sm font-medium text-gold-deep hover:text-gold dark:text-gold" onClick={onBack}>
        Back to sign in
      </button>
    </div>
  )
}
