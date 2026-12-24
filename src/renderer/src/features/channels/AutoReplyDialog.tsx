import { useRef, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { EmojiTextarea } from '@/components/EmojiField'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { describeRule, parseWords, PLACEHOLDERS, REPLIES_PER_MINUTE, renderReply, SAMPLE, type AutoReplyRule, type Trigger } from '@/lib/autoReply'
import { utf8 } from '@/lib/meshcore/bytes'
import type { ChannelInfo } from '@/lib/meshcore/types'
import { channelConv, maxTextBytes } from '@/lib/session'
import { newRule, removeRule, restoreRule, saveRule, setRuleEnabled, useAutoReplies } from '@/store/autoReplies'
import { useSettings } from '@/store/settings'
import { cn } from '@/lib/utils'

/** A channel's auto reply rules: the list, and the editor for one. */
export function AutoReplyDialog({ channel, onOpenChange }: { channel: ChannelInfo | null; onOpenChange: (o: boolean) => void }) {
  const [editing, setEditing] = useState<AutoReplyRule | null>(null)
  return (
    <Dialog
      open={!!channel}
      onOpenChange={(o) => {
        if (!o) setEditing(null)
        onOpenChange(o)
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        {channel &&
          (editing ? (
            <RuleEditor key={editing.id} channel={channel} initial={editing} onDone={() => setEditing(null)} />
          ) : (
            <RuleList channel={channel} onEdit={setEditing} />
          ))}
      </DialogContent>
    </Dialog>
  )
}

function RuleList({ channel, onEdit }: { channel: ChannelInfo; onEdit: (r: AutoReplyRule) => void }) {
  const conv = channelConv(channel.secret)
  const all = useAutoReplies((s) => s.rules)
  const rules = all.filter((r) => r.conv === conv)

  function remove(rule: AutoReplyRule) {
    const at = useAutoReplies.getState().rules.indexOf(rule)
    removeRule(rule.id)
    toast('Rule deleted', {
      action: { label: 'Undo', onClick: () => restoreRule(rule, at) },
    })
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Auto replies in {channel.name}</DialogTitle>
        <DialogDescription>Answers messages in this channel for you while MeshCore Manager is open and connected to your radio.</DialogDescription>
      </DialogHeader>
      {rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rules yet.</p>
      ) : (
        <ul className="min-w-0 divide-y rounded-md border">
          {rules.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2.5 pr-2 pl-3">
              <div className={cn('min-w-0 flex-1', !r.enabled && 'opacity-60')}>
                <p className="text-sm">{describeRule(r)}</p>
                <p className="truncate font-mono text-xs text-muted-foreground">{r.response}</p>
              </div>
              <Switch checked={r.enabled} onCheckedChange={(v) => setRuleEnabled(r.id, v)} aria-label={r.enabled ? 'Turn off' : 'Turn on'} />
              <Button size="icon" variant="ghost" className="size-8" aria-label="Edit rule" onClick={() => onEdit(r)}>
                <Pencil className="size-4" />
              </Button>
              <Button size="icon" variant="ghost" className="size-8" aria-label="Delete rule" onClick={() => remove(r)}>
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        The first rule that matches a message answers it. To spare the mesh, at most {REPLIES_PER_MINUTE} auto replies go out a minute,
        and messages your radio kept while the app was closed get none.
      </p>
      <DialogFooter>
        <Button variant="outline" onClick={() => onEdit(newRule(conv))}>
          <Plus className="size-4" /> Add a rule
        </Button>
      </DialogFooter>
    </>
  )
}

const TRIGGER_LABELS: Record<Trigger, string> = {
  mention: 'Someone mentions you',
  contains: 'A message contains a word',
  starts: 'A message starts with a word',
  any: 'Any message',
}
const HOPS = [0, 1, 2, 3, 4, 5, 6, 8, 10]
const DELAYS = [2, 5, 10, 30, 60]
const COOLDOWNS = [30, 60, 300, 900, 3600]
const seconds = (s: number) => (s < 60 ? `${s} s` : s < 3600 ? `${s / 60} min` : `${s / 3600} h`)

function RuleEditor({ channel, initial, onDone }: { channel: ChannelInfo; initial: AutoReplyRule; onDone: () => void }) {
  const use24h = useSettings((s) => s.use24h)
  const isNew = !useAutoReplies.getState().rules.some((r) => r.id === initial.id)
  const [trigger, setTrigger] = useState(initial.trigger)
  const [words, setWords] = useState(initial.words.join(', '))
  const [response, setResponse] = useState(initial.response)
  const [maxHops, setMaxHops] = useState(initial.maxHops)
  const [delay, setDelay] = useState(initial.delay)
  const [cooldown, setCooldown] = useState(initial.cooldown)
  const box = useRef<HTMLTextAreaElement>(null)

  const needsWords = trigger === 'contains' || trigger === 'starts'
  const wordList = parseWords(words)
  const limit = maxTextBytes(channelConv(channel.secret))
  const sample = renderReply(response, { ...SAMPLE, at: Date.now(), channel: channel.name }, use24h, Infinity)
  const over = utf8(sample).length - limit
  const ready = response.trim() !== '' && (!needsWords || wordList.length > 0)

  /** Puts a placeholder where the cursor is. */
  function insert(key: string) {
    const el = box.current
    const tag = `{${key}}`
    const start = el?.selectionStart ?? response.length
    const end = el?.selectionEnd ?? response.length
    setResponse(response.slice(0, start) + tag + response.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + tag.length, start + tag.length)
    })
  }

  function save() {
    saveRule({ ...initial, trigger, words: needsWords ? wordList : [], response: response.trim(), maxHops, delay, cooldown })
    onDone()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isNew ? 'New auto reply' : 'Edit auto reply'}</DialogTitle>
        <DialogDescription>In {channel.name}.</DialogDescription>
      </DialogHeader>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) save()
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="ar-when">When</Label>
          <Select value={trigger} onValueChange={(v) => setTrigger(v as Trigger)}>
            <SelectTrigger id="ar-when" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(TRIGGER_LABELS) as Trigger[]).map((t) => (
                <SelectItem key={t} value={t}>
                  {TRIGGER_LABELS[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {trigger === 'any' && (
            <p className="text-xs text-muted-foreground">Answers everyone who posts here. Best kept to a quiet test channel.</p>
          )}
        </div>

        {needsWords && (
          <div className="space-y-1.5">
            <Label htmlFor="ar-words">{trigger === 'starts' ? 'Starts with' : 'Words'}</Label>
            <Input
              id="ar-words"
              value={words}
              onChange={(e) => setWords(e.target.value)}
              placeholder={trigger === 'starts' ? '!ping' : 'test, ping'}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              Any of these, separated by commas. Capitals don’t matter{trigger === 'contains' ? ', and “test” doesn’t match “testing”' : ''}.
            </p>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="ar-reply">Reply</Label>
          <EmojiTextarea id="ar-reply" ref={box} value={response} onChange={(e) => setResponse(e.target.value)} rows={3} className="font-mono text-sm" />
          <div className="flex flex-wrap gap-1.5">
            {PLACEHOLDERS.map((p) => (
              <Tooltip key={p.key}>
                <TooltipTrigger asChild>
                  <Button type="button" size="sm" variant="outline" className="h-6 px-2 font-mono text-[11px]" onClick={() => insert(p.key)}>
                    {`{${p.key}}`}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{p.hint}</TooltipContent>
              </Tooltip>
            ))}
          </div>
          <div className="rounded-md bg-muted px-3 py-2 text-sm">
            <p className="text-xs text-muted-foreground">Alice’s message, 2 hops away, would get:</p>
            <p className="mt-0.5 break-words">{sample || <span className="text-muted-foreground">Nothing</span>}</p>
          </div>
          <p className={cn('text-xs', over > 0 ? 'text-destructive' : 'text-muted-foreground')}>
            {over > 0
              ? `${over} byte${over === 1 ? '' : 's'} too long: the end will be cut off.`
              : `${utf8(sample).length} of ${limit} bytes. Longer names and paths make it longer.`}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="ar-hops">Messages from</Label>
            <Select value={maxHops === null ? 'any' : String(maxHops)} onValueChange={(v) => setMaxHops(v === 'any' ? null : Number(v))}>
              <SelectTrigger id="ar-hops" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any distance</SelectItem>
                {HOPS.map((h) => (
                  <SelectItem key={h} value={String(h)}>
                    {h === 0 ? 'Direct only' : `Up to ${h} hop${h === 1 ? '' : 's'}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ar-wait">Wait</Label>
            <Select value={String(delay)} onValueChange={(v) => setDelay(Number(v))}>
              <SelectTrigger id="ar-wait" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DELAYS.map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {seconds(d)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ar-again">Same sender again</Label>
            <Select value={String(cooldown)} onValueChange={(v) => setCooldown(Number(v))}>
              <SelectTrigger id="ar-again" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COOLDOWNS.map((c) => (
                  <SelectItem key={c} value={String(c)}>
                    {seconds(c)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">
          The wait lets repeats of the message die down first, so your reply doesn’t collide with them.
        </p>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={!ready}>
            {isNew ? 'Add rule' : 'Save'}
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}
