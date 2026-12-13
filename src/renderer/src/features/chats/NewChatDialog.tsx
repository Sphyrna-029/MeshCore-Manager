import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { NodeIcon } from '@/components/NodeIcon'
import { AdvType } from '@/lib/meshcore/constants'
import { useMesh } from '@/store/mesh'
import { displayName, useNotes } from '@/store/notes'

export function NewChatDialog({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onPick: (keyHex: string) => void
}) {
  const contacts = useMesh((s) => s.contacts)
  const notes = useNotes((s) => s.notes)
  const list = Object.entries(contacts)
    .filter(([, c]) => c.type === AdvType.Chat || c.type === AdvType.Room)
    .map(([key, c]) => ({ key, c, name: displayName(key, c.name, notes) }))
    .sort((a, b) => a.name.localeCompare(b.name))

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="New message" description="Pick a contact or room server">
      <CommandInput placeholder="Search contacts" />
      <CommandList>
        <CommandEmpty>No contacts found.</CommandEmpty>
        <CommandGroup heading="Companions and rooms">
          {list.map(({ key, c, name }) => {
            return (
              <CommandItem
                key={key}
                value={`${name} ${c.name} ${key}`}
                onSelect={() => {
                  onPick(key)
                  onOpenChange(false)
                }}
              >
                <NodeIcon type={c.type} className="text-muted-foreground" />
                <span className="truncate">{name}</span>
                {name !== c.name && <span className="truncate text-muted-foreground">{c.name}</span>}
                <span className="ml-auto font-mono text-xs text-muted-foreground">{key.slice(0, 8)}</span>
              </CommandItem>
            )
          })}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
