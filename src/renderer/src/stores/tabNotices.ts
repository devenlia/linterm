import { create } from 'zustand'
import { nextNotice, type NoticeEvent, type TabNotice } from '@shared/tabNotice'

/** Notices of tabs whose connection failed or ended, by terminal */
export const useTabNotices = create<Record<string, TabNotice>>(() => ({}))

export const getNotice = (termId: string): TabNotice | undefined => useTabNotices.getState()[termId]

export function showNotice(termId: string, event: NoticeEvent): void {
  useTabNotices.setState({ [termId]: nextNotice(getNotice(termId), event, Date.now()) })
}

export function setNoticeRetrying(termId: string): void {
  const notice = getNotice(termId)
  if (notice) useTabNotices.setState({ [termId]: { ...notice, retrying: true } })
}

export function clearNotice(termId: string): void {
  if (!getNotice(termId)) return
  const next = { ...useTabNotices.getState() }
  delete next[termId]
  useTabNotices.setState(next, true)
}
