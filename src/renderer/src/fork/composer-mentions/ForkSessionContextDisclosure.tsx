import { ChevronRight, MessageSquareText } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { useNativeChatDisclosure } from '@/components/native-chat/messages/disclosure/native-chat-disclosure-store'
import { useTranslate } from '@/i18n/use-translate'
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
  const t = useTranslate()
  const { open, setOpen } = useNativeChatDisclosure(`fork-session-context:${messageId}`, false)
  const id = useId()
  return (
    <div className="mt-2 min-w-0">
      <Button
        type="button"
        variant="outline-disclosure"
        size="xs"
        className="h-auto max-w-full items-start whitespace-normal text-left"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <MessageSquareText aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">
          {t(
            'components.native-chat.userMessage.forkReferencedSessions',
            'Referenced Orca sessions: {{titles}}',
            {
              titles: reference.titles.join(' · ')
            }
          )}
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
