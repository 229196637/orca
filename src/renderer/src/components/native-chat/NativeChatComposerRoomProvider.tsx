import type { ReactNode } from 'react'
import {
  NativeChatRoomContext,
  type useNativeChatComposerMentions
} from './native-chat-composer-room'
import { NativeChatBotChatChooserContext } from './native-chat-room-context'
import { NativeChatComposerHostOfflineContext } from './attachments/uploads/native-chat-upload-refusal-copy'
import {
  ForkComposerMentionsProvider,
  type ForkComposerMentionsProviderState
} from '@/fork/composer-mentions/ForkComposerMentionsContext' // [orca-fork:composer-mentions]

/** What a composer's `@` list and its bot pills read: the room's members and the chat chooser. */
export function NativeChatComposerRoomProvider({
  mentions,
  uploadCtx = null,
  children
}: {
  mentions: Pick<ReturnType<typeof useNativeChatComposerMentions>, 'roomContext' | 'chooser'> & {
    forkProviderState?: ForkComposerMentionsProviderState // [orca-fork:composer-mentions]
  }
  uploadCtx?: { hostOffline: boolean; scope?: string } | null
  children: ReactNode
}): React.JSX.Element {
  const inner = (
    <NativeChatComposerHostOfflineContext value={uploadCtx}>
      <NativeChatRoomContext.Provider value={mentions.roomContext}>
        <NativeChatBotChatChooserContext.Provider value={mentions.chooser}>
          {children}
        </NativeChatBotChatChooserContext.Provider>
      </NativeChatRoomContext.Provider>
    </NativeChatComposerHostOfflineContext>
  )
  return mentions.forkProviderState ? (
    <ForkComposerMentionsProvider state={mentions.forkProviderState}>
      {inner}
    </ForkComposerMentionsProvider>
  ) : (
    inner
  ) // [orca-fork:composer-mentions]
}
