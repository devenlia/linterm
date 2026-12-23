import { useLoginPrompt } from '@/stores/loginPrompts'
import { PromptView } from '../dialogs/SshPromptDialog'

/** Login of the connection of a tab (password, passphrase, token, username), shown over the terminal or remote desktop */
export function LoginForm({ termId, background }: { termId: string; background?: string }) {
  const prompt = useLoginPrompt(termId)
  if (!prompt) return null
  return (
    <div
      className="absolute inset-0 z-20 flex overflow-auto bg-content p-4"
      style={{ background }}
      // The menu of the terminal does not apply to the form
      onContextMenu={(e) => e.stopPropagation()}
    >
      <PromptView key={prompt.requestId} prompt={prompt} termId={termId} />
    </div>
  )
}
