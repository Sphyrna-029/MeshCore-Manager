import { NodeIcon } from '@/components/NodeIcon'
import { Button } from '@/components/ui/button'
import { blockId, sameNode, type BlockedNode } from '@/lib/blocks'
import { AdvTypeName } from '@/lib/meshcore/constants'
import { relativeTime } from '@/lib/format'
import { blockLabel, unblock, useBlocks } from '@/store/blocks'
import { useMesh } from '@/store/mesh'
import { useNotes } from '@/store/notes'
import { useUi } from '@/store/ui'
import { cn } from '@/lib/utils'

/** Everything blocked, newest first, with what each block matches on. */
export function BlockedList({ q }: { q: string }) {
  const list = useBlocks((s) => s.list)
  const contacts = useMesh((s) => s.contacts)
  const detailKey = useUi((s) => s.detailKey)
  useNotes((s) => s.notes) // labels show nicknames
  const needle = q.trim().toLowerCase()

  const rows = list
    .map((b) => ({ b, key: b.key && Object.keys(contacts).find((k) => sameNode(k, b.key!)) }))
    .filter(({ b }) => !needle || blockLabel(b).toLowerCase().includes(needle) || b.name.toLowerCase().includes(needle) || b.key?.startsWith(needle))
    .sort((x, y) => y.b.at - x.b.at)

  return (
    <>
      <p className="max-w-3xl px-4 pb-2 text-xs text-muted-foreground md:px-6">
        Their messages are ignored on this computer: not saved, and no notifications. The radio still receives them, so a
        blocked sender sees direct messages as delivered. Channel messages carry only a name, so in channels anyone posting
        under a blocked name is hidden.
      </p>
      {rows.length === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">No matches.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-background text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 pl-4 text-left font-medium md:pl-6">Name</th>
              <th className="w-px px-3 py-2 text-left font-medium whitespace-nowrap md:w-auto">Blocked</th>
              <th className="w-px py-2 pr-4 text-right font-medium md:w-auto md:pr-6" />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ b, key }) => {
              const contact = key ? contacts[key] : undefined
              return (
                <tr
                  key={blockId(b)}
                  onClick={() => key && useUi.getState().set({ detailKey: key })}
                  className={cn('border-b transition-colors duration-150', key && 'cursor-pointer hover:bg-accent/60', key && detailKey === key && 'bg-accent')}
                >
                  <td className="max-w-0 py-2 pl-4 md:max-w-none md:pl-6">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <NodeIcon type={contact?.type ?? b.type ?? 0} className="shrink-0 text-muted-foreground" />
                      <span className="truncate font-medium">{blockLabel(b)}</span>
                      <span className="truncate text-muted-foreground">{matchedOn(b, contact?.type)}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{relativeTime(b.at)}</td>
                  <td className="py-2 pr-4 text-right md:pr-6">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7"
                      onClick={(e) => {
                        e.stopPropagation()
                        unblock(blockId(b))
                      }}
                    >
                      Unblock
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </>
  )
}

function matchedOn(b: BlockedNode, type: number | undefined): string {
  if (!b.key) return 'Channel sender, by name'
  if (type !== undefined) return AdvTypeName[type] ?? ''
  return 'Not a contact'
}
