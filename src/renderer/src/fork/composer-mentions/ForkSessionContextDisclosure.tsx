import { ChevronRight, MessageSquareText } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { useNativeChatDisclosure } from '@/components/native-chat/messages/disclosure/native-chat-disclosure-store'
import { cn } from '@/lib/class-names'
import {
  splitForkSessionContext,
  type ForkSessionContextEnvelope
} from '../../../../shared/fork/composer-mentions/session-context-envelope'

export { splitForkSessionContext }

export function ForkSessionContextDisclosure({
  messageId,
  reference
}: {
  messageId: string
  reference: ForkSessionContextEnvelope | null
}): React.JSX.Element | null {
  return reference ? <SessionContextDetails messageId={messageId} reference={reference} /> : null
}

function SessionContextDetails({
  messageId,
  reference
}: {
  messageId: string
  reference: ForkSessionContextEnvelope
}): React.JSX.Element {
  const { open, setOpen } = useNativeChatDisclosure(`fork-session-context:${messageId}`, false)
  const id = useId()
  return (
    <div className="mt-2 min-w-0">
      <Button
        type="button"
        variant="outline"
        size="xs"
        className="h-auto max-w-full items-start gap-1.5 whitespace-normal text-left text-xs text-muted-foreground"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <MessageSquareText aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">
          已引用 Orca 会话：{reference.titles.join('、')}
        </span>
        <ChevronRight aria-hidden className={cn('size-3.5 shrink-0', open && 'rotate-90')} />
      </Button>
      {open ? (
        <div
          id={id}
          className="mt-1.5 border-l border-border pl-2.5 text-xs whitespace-pre-wrap wrap-anywhere text-chat-foreground-faint"
        >
          {reference.context}
        </div>
      ) : null}
    </div>
  )
}
