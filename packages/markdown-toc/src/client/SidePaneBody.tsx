import * as React from 'react'
import { FloatIcon } from './ModeIcons'
import { OutlinePanel } from './OutlinePanel'
import { readSidePane, requestSidePaneFloat, subscribeSidePane } from './sidePane'
import type { LocaleKey } from './types'

type Props = {
  t: (key: LocaleKey) => string
  useTabInfo: () => { tab: { navigation: { params?: { token?: string } } } }
}

/** Native sidebar tab used when a side conversation's outline is moved into a split pane. */
export function SidePaneBody({ t, useTabInfo }: Props) {
  const token = useTabInfo().tab.navigation.params?.token
  const value = React.useSyncExternalStore(
    (notify) => subscribeSidePane(token, notify),
    () => readSidePane(token),
  )
  function jump(el: HTMLElement) {
    if (!value || !el.isConnected || !value.root.contains(el)) return
    const root = value.root
    root.scrollTo({
      top: root.scrollTop + el.getBoundingClientRect().top - root.getBoundingClientRect().top - 24,
      behavior: 'instant',
    })
  }
  if (value === undefined) {
    return <p style={{ padding: 16, color: 'var(--dsw-alias-label-secondary)' }}>{t('gone')}</p>
  }
  return (
    <OutlinePanel
      value={value}
      t={t}
      jump={jump}
      action={{
        label: t('float'),
        title: t('floatTitle'),
        icon: <FloatIcon />,
        onClick: () => requestSidePaneFloat(token),
      }}
    />
  )
}
