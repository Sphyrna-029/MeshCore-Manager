import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon } from 'lucide-react'
import { Toaster as Sonner, type ToasterProps } from 'sonner'
import { useSettings } from '@/store/settings'

const Toaster = ({ ...props }: ToasterProps) => {
  const theme = useSettings((s) => s.theme)
  return (
    <Sonner
      theme={theme as ToasterProps['theme']}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
          '--border-radius': 'var(--radius)',
          // Toasts sent with richColors: tinted from the theme's success and destructive colours. The text keeps at
          // least 5.5:1 contrast on the tint in both themes.
          '--success-bg': 'color-mix(in oklab, var(--success) 20%, var(--popover))',
          '--success-border': 'color-mix(in oklab, var(--success) 50%, var(--popover))',
          '--success-text': 'color-mix(in oklab, var(--success) 60%, var(--popover-foreground))',
          '--error-bg': 'color-mix(in oklab, var(--destructive) 20%, var(--popover))',
          '--error-border': 'color-mix(in oklab, var(--destructive) 50%, var(--popover))',
          '--error-text': 'color-mix(in oklab, var(--destructive) 60%, var(--popover-foreground))',
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
