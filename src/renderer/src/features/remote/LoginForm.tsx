import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { loginTo, roleName, savedPassword } from '@/lib/remote'
import { errorText } from '@/lib/session'
import type { Contact } from '@/lib/meshcore/types'
import { cn } from '@/lib/utils'
import { contactName } from '@/store/notes'

export function LoginForm({
  contact,
  compact,
  hint,
  wide,
  onLoggedIn,
  placeholder = 'Password (blank for guest)',
}: {
  contact: Contact
  compact?: boolean
  hint?: string
  /** A full-width button. */
  wide?: boolean
  onLoggedIn?: () => void
  /** For the compact form's box. */
  placeholder?: string
}) {
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void savedPassword(contact).then((p) => p !== undefined && setPassword(p))
  }, [contact])

  async function submit() {
    setBusy(true)
    try {
      const r = await loginTo(contact, password, remember)
      if (r.success) {
        toast.success(`Logged in to ${contactName(contact)}`, { description: roleName(r) })
        onLoggedIn?.()
      }
      else toast.error('Login refused', { description: 'Wrong password, or guest access is off.' })
    } catch (e) {
      toast.error('No reply', { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className={cn(compact ? 'flex flex-wrap items-center gap-2' : 'space-y-3')}
    >
      {!compact && (
        <div className="space-y-1.5">
          <Label htmlFor="login-pw">Password</Label>
          <Input id="login-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={15} autoFocus={compact} />
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      )}
      {compact && (
        <Input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          maxLength={15}
          placeholder={placeholder}
          className="h-8 w-56"
          aria-label="Password"
        />
      )}
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
        Remember on this computer
      </label>
      <Button type="submit" size={compact ? 'sm' : 'default'} disabled={busy} className={cn(wide && 'w-full')}>
        {busy && <Loader2 className="size-4 animate-spin" />}
        Log in
      </Button>
    </form>
  )
}
