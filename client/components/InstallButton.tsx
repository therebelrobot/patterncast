import { useEffect, useState } from 'react'

/**
 * The install affordance for the shell cache in `client/offline.ts`.
 *
 * Where the browser fires `beforeinstallprompt` we hold the event and offer a real install button;
 * where it does not (notably iOS Safari) a plain Add-to-Home-Screen hint is shown instead. Nothing
 * about install is stored: the prompt is session-only React state.
 */
interface InstallPromptEvent extends Event {
  readonly prompt: () => Promise<void>
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>
}

export function InstallButton() {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null)
  const [installed, setInstalled] = useState(false)

  useEffect(() => {
    const onBeforeInstall = (event: Event): void => {
      event.preventDefault()
      setPrompt(event as InstallPromptEvent)
    }
    const onInstalled = (): void => {
      setInstalled(true)
      setPrompt(null)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  async function install(): Promise<void> {
    if (!prompt) return
    await prompt.prompt()
    await prompt.userChoice
    setPrompt(null)
  }

  if (installed) {
    return (
      <p className="install-note" role="status">
        patterncast is installed. It opens offline after the first visit.
      </p>
    )
  }

  if (prompt) {
    return (
      <button type="button" className="install-button no-print" onClick={() => void install()}>
        Install patterncast
      </button>
    )
  }

  return (
    <details className="install-fallback no-print">
      <summary>Install patterncast</summary>
      <p>
        On a phone, use your browser’s <strong>Add to Home Screen</strong> menu to keep the app a tap
        away. After the first visit it opens without a network.
      </p>
    </details>
  )
}
