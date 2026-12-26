import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import {
  NativeChatMentionOption,
  NativeChatUnavailableMentions,
  groupNativeChatMentionValues,
  nativeChatMentionEmptyText,
  nativeChatMentionTitle
} from '@/components/native-chat/NativeChatMentionOption'
import { NativeChatMentionMenu } from '@/components/native-chat/composer/pickers/NativeChatAutocompleteMenus'
import { PickerGroupHeading } from '@/components/native-chat/NativeChatPickerGroupHeading'
import { NativeChatRoomContext } from '@/components/native-chat/native-chat-room-context'
import { nativeChatMentionValue } from '@/components/native-chat/composer/native-chat-composer-types'
import type { NativeChatMentionFiles } from '@/components/native-chat/composer/pickers/use-native-chat-mention-files'
import {
  PickerListbox,
  PickerOptionButton,
  PickerStatus
} from '@/components/native-chat/composer/pickers/NativeChatPickerParts'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import { ForkComposerMentionsContext, ForkMentionMenuTail } from './ForkComposerMentionsContext'

export function ForkAwareMentionMenu(
  props: React.ComponentProps<typeof NativeChatMentionMenu>
): React.JSX.Element {
  const ctx = useContext(ForkComposerMentionsContext)
  const room = useContext(NativeChatRoomContext)
  if (!ctx || room?.chats?.drill.open) {
    return <NativeChatMentionMenu {...props} />
  }
  const fork =
    ctx.modelsByValue.size > 0 ||
    ctx.sessionsByValue.size > 0 ||
    ctx.scope === 'model' ||
    ctx.scope === 'session'
  return fork ? <ForkMentionMenu {...props} /> : <NativeChatMentionMenu {...props} />
}

export const ForkMentionMenu = memo(function ForkMentionMenu({
  mention,
  activeIndex,
  listboxId,
  onChoose,
  onHover
}: {
  mention: NativeChatMentionFiles
  activeIndex: number
  listboxId: string
  onChoose: (path: string) => void
  onHover?: (index: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()
  const activeItemRef = useRef<HTMLButtonElement | null>(null)
  const chooseRef = useRef(onChoose)
  useLayoutEffect(() => {
    chooseRef.current = onChoose
  }, [onChoose])
  const choose = useCallback((value: string) => chooseRef.current(value), [])
  const room = useContext(NativeChatRoomContext)
  const forkCtx = useContext(ForkComposerMentionsContext)
  const { files } = mention
  const selectedIndex = Math.min(activeIndex, files.length - 1)

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex, mention.files])

  const memberOf = (value: string) =>
    room?.mentions.find((entry) => nativeChatMentionValue(entry) === value) ??
    room?.agents?.find((entry) => nativeChatMentionValue(entry) === value)
  const matchOf = (value: string) => room?.matches?.find((match) => match.value === value)

  const members = room?.mentions
  const agents = room?.agents
  const { bots, agentCount, listed } = useMemo(
    () => groupNativeChatMentionValues(files, members, agents),
    [files, members, agents]
  )
  const tail = useMemo(() => files.slice(listed), [files, listed])
  const recent = Math.min(room?.recentCount ?? 0, bots)
  const grouped = room?.withFiles === true && bots + room.unavailable.length > 0
  const botsHeaded = grouped || agentCount > 0 || recent > 0
  const pausedListed = grouped && (room?.unavailable.length ?? 0) > 0
  const headed = grouped || agentCount > 0

  const statusText =
    files.length > 0
      ? null
      : mention.loading || forkCtx?.loading
        ? forkCtx?.scope === 'session'
          ? '加载会话中...'
          : forkCtx?.scope === 'model'
            ? '加载模型中...'
            : t('components.native-chat.composer.loadingFiles', 'Loading files...')
        : forkCtx?.scope === 'session'
          ? '没有匹配的会话'
          : forkCtx?.scope === 'model'
            ? '没有匹配的模型'
            : nativeChatMentionEmptyText(room !== null, room?.query)

  const renderUpstreamOption = (path: string, index: number) => {
    const member = room ? memberOf(path) : undefined
    return (
      <PickerOptionButton
        key={path}
        id={`${listboxId}-option-${index}`}
        selected={index === selectedIndex}
        activeItemRef={activeItemRef}
        onChoose={() => choose(path)}
        onHover={onHover ? () => onHover(index) : undefined}
        title={room ? nativeChatMentionTitle(path, room.mentions) : undefined}
        className={cn(member && 'items-center')}
      >
        <NativeChatMentionOption
          value={path}
          member={member}
          match={room ? matchOf(path) : undefined}
        />
      </PickerOptionButton>
    )
  }

  return (
    <PickerListbox id={listboxId} maxHeight="calc(var(--spacing) * 74)">
      {recent > 0 ? <PickerGroupHeading kind="recent" /> : null}
      {bots > 0 || pausedListed ? (
        <div className="flex flex-col gap-0.5">
          {files.slice(0, recent).map(renderUpstreamOption)}
          {botsHeaded && (bots > recent || pausedListed) ? (
            <PickerGroupHeading kind="bots" />
          ) : null}
          {files
            .slice(recent, bots)
            .map((path, index) => renderUpstreamOption(path, index + recent))}
        </div>
      ) : null}
      {grouped ? <NativeChatUnavailableMentions room={room} /> : null}
      {agentCount > 0 ? (
        <>
          <PickerGroupHeading kind="agents" />
          <div className="flex flex-col gap-0.5">
            {files
              .slice(bots, listed)
              .map((path, index) => renderUpstreamOption(path, index + bots))}
          </div>
        </>
      ) : null}
      <ForkMentionMenuTail
        values={tail}
        baseIndex={listed}
        selectedIndex={selectedIndex}
        listboxId={listboxId}
        activeItemRef={activeItemRef}
        hasUpstreamGroups={headed}
        onChoose={choose}
        onHover={onHover}
        renderFileOption={renderUpstreamOption}
      />
      {statusText ? (
        <PickerStatus>
          {mention.loading || forkCtx?.loading ? <LoadingSpinner className="size-3.5" /> : null}
          {statusText}
        </PickerStatus>
      ) : null}
    </PickerListbox>
  )
})
