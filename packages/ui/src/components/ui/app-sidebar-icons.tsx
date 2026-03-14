import type { AppSidebarIcon } from './app-sidebar'
import MingcuteBookFill from '~icons/mingcute/book-2-fill'
import MingcuteBookLine from '~icons/mingcute/book-2-line'
import MingcuteDocumentFill from '~icons/mingcute/document-fill'
import MingcuteDocumentLine from '~icons/mingcute/document-line'
import MingcuteCheckCircleFill from '~icons/mingcute/check-circle-fill'
import MingcuteCheckCircleLine from '~icons/mingcute/check-circle-line'
import MingcuteDownload3Fill from '~icons/mingcute/download-3-fill'
import MingcuteDownload3Line from '~icons/mingcute/download-3-line'
import MingcuteInformationFill from '~icons/mingcute/information-fill'
import MingcuteInformationLine from '~icons/mingcute/information-line'
import MingcutePicAiFill from '~icons/mingcute/pic-ai-fill'
import MingcutePicAiLine from '~icons/mingcute/pic-ai-line'
import MingcuteRssFill from '~icons/mingcute/rss-fill'
import MingcuteRssLine from '~icons/mingcute/rss-line'
import MingcuteSettingsFill from '~icons/mingcute/settings-3-fill'
import MingcuteSettingsLine from '~icons/mingcute/settings-3-line'

interface AppSidebarIcons {
  home: AppSidebarIcon
  book: AppSidebarIcon
  infographic: AppSidebarIcon
  markdown: AppSidebarIcon
  subscriptions: AppSidebarIcon
  supportedSites: AppSidebarIcon
  settings: AppSidebarIcon
  about: AppSidebarIcon
}

const appSidebarIcons: AppSidebarIcons = {
  home: {
    active: MingcuteDownload3Fill,
    inactive: MingcuteDownload3Line
  },
  book: {
    active: MingcuteBookFill,
    inactive: MingcuteBookLine
  },
  infographic: {
    active: MingcutePicAiFill,
    inactive: MingcutePicAiLine
  },
  markdown: {
    active: MingcuteDocumentFill,
    inactive: MingcuteDocumentLine
  },
  subscriptions: {
    active: MingcuteRssFill,
    inactive: MingcuteRssLine
  },
  supportedSites: {
    active: MingcuteCheckCircleFill,
    inactive: MingcuteCheckCircleLine
  },
  settings: {
    active: MingcuteSettingsFill,
    inactive: MingcuteSettingsLine
  },
  about: {
    active: MingcuteInformationFill,
    inactive: MingcuteInformationLine
  }
}

export { appSidebarIcons }
export type { AppSidebarIcons }
