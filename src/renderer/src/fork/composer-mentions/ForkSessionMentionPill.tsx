import { Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { MessageSquareText } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { NativeChatPromptPill } from '@/components/native-chat/composer/editor/NativeChatPromptPill'
import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import type { TerminalAgent } from '../../../../shared/agent-status/identity/terminal-agent'
import {
  sessionMentionKey,
  sessionMentionSpec
} from '../../../../shared/fork/composer-mentions/session-mention-token'
import { cleanForkSessionTitle } from '../../../../shared/fork/composer-mentions/session-title-formatter'
import { lookupForkMentionSession } from './session-mention-registry'

export function ForkSessionMentionPill({ node, selected }: NodeViewProps): React.JSX.Element {
  const agent = String(node.attrs.agent ?? '')
  const id = String(node.attrs.id ?? '')
  const cached = lookupForkMentionSession(agent, id)
  const rawTitle = String(node.attrs.title ?? id)
  const title = cached
    ? cleanForkSessionTitle(cached)
    : cleanForkSessionTitle({ title: rawTitle, sessionId: id })
  const agentLabel = agent ? formatAgentTypeLabel(agent) : 'Session'
  const detailParts = [
    agentLabel,
    cached?.branch ?? null,
    cached?.messageCount ? `${cached.messageCount} msgs` : null
  ].filter(Boolean)
  const tooltip = `${title} (${detailParts.join(' · ')})`

  return (
    <NodeViewWrapper
      as="span"
      className="inline"
      contentEditable={false}
      data-fork-session-mention={sessionMentionKey(agent, id)}
    >
      <NativeChatPromptPill
        icon={MessageSquareText}
        avatar={agent ? <AgentIcon agent={agent as TerminalAgent} size={12} /> : undefined}
        label={title}
        spokenLabel={`Referenced session: ${title}`}
        title={tooltip}
        selected={selected}
        className="max-w-[220px]"
      />
    </NodeViewWrapper>
  )
}

export const ForkSessionMention = Node.create({
  ...sessionMentionSpec,
  addNodeView: () => ReactNodeViewRenderer(ForkSessionMentionPill)
})
