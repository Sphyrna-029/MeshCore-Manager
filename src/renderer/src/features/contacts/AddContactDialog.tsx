import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { errorText } from '@/lib/session'
import { parseMeshUri } from '@/lib/uri'
import { addContactFromLink, importAdvertHex } from './importLinks'

export function AddContactDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    setBusy(true)
    try {
      const v = value.trim()
      const parsed = parseMeshUri(v)
      if (parsed?.kind === 'contact') {
        await addContactFromLink(parsed.name, parsed.publicKey, parsed.type)
        toast.success(`Added ${parsed.name}`)
      } else if (/^[0-9a-f\s]+$/i.test(v)) {
        await importAdvertHex(v)
        toast.success('Contact imported')
      } else {
        throw new Error('Paste a meshcore://contact link or a hex advert')
      }
      setValue('')
      onOpenChange(false)
    } catch (e) {
      toast.error('Could not add contact', { description: errorText(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <DialogHeader>
            <DialogTitle>Add contact</DialogTitle>
            <DialogDescription>
              Most contacts are added automatically when their adverts are heard. To add one by hand, paste a contact link from
              a QR code, or a signed advert exported from another radio.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="add-contact">Link or advert</Label>
            <Textarea
              id="add-contact"
              autoFocus
              rows={4}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="meshcore://contact/add?name=…&public_key=…&type=1"
              className="font-mono text-xs"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!value.trim() || busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
