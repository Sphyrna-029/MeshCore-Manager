import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

interface Props {
  /** `view`: one screen failed, and the rest of the app still works. `app`: nothing else is showing. */
  scope: 'view' | 'app'
  children: ReactNode
}

interface State {
  error: Error | null
  componentStack?: string
  copied: boolean
}

/** Shows a way out instead of a blank page when rendering throws. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, copied: false }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Render failed', error, info.componentStack)
    this.setState({ componentStack: info.componentStack ?? undefined })
  }

  private copy = () => {
    const { error, componentStack } = this.state
    const details = [error?.stack ?? String(error), componentStack && `Component stack:${componentStack}`, `Location: ${location.href}`, navigator.userAgent]
      .filter(Boolean)
      .join('\n\n')
    void navigator.clipboard.writeText(details).then(() => this.setState({ copied: true }))
  }

  render() {
    const { error, copied } = this.state
    if (!error) return this.props.children
    const view = this.props.scope === 'view'
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <p className="font-medium">{view ? 'This screen stopped working' : 'The app stopped working'}</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          Your messages and settings are saved. Reload to start again{view ? ', or open another screen from the menu' : ''}.
        </p>
        <pre className="mt-2 max-h-32 w-full max-w-md overflow-auto rounded-md border bg-muted px-3 py-2 text-left font-mono text-xs break-words whitespace-pre-wrap text-muted-foreground">
          {error.message || error.name}
        </pre>
        <div className="mt-2 flex gap-2">
          <Button onClick={() => location.reload()}>Reload</Button>
          <Button variant="outline" onClick={this.copy}>
            {copied ? 'Copied' : 'Copy error details'}
          </Button>
        </div>
      </div>
    )
  }
}
