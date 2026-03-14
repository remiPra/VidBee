import { oc } from '@orpc/contract'
import {
  BookGenerateInputSchema,
  BookGenerateOutputSchema,
  BookStatusInputSchema,
  BookStatusOutputSchema,
  InfographicGenerateInputSchema,
  InfographicGenerateOutputSchema,
  InfographicStatusInputSchema,
  InfographicStatusOutputSchema,
  MarkdownGenerateInputSchema,
  MarkdownGenerateOutputSchema,
  MarkdownStatusInputSchema,
  MarkdownStatusOutputSchema,
  CancelDownloadInputSchema,
  CancelDownloadOutputSchema,
  DirectoryListInputSchema,
  CreateDownloadInputSchema,
  CreateDownloadOutputSchema,
  FileExistsOutputSchema,
  FileOperationOutputSchema,
  FilePathInputSchema,
  ListDirectoriesOutputSchema,
  ListDownloadsOutputSchema,
  ListHistoryOutputSchema,
  PlaylistDownloadInputSchema,
  PlaylistDownloadOutputSchema,
  PlaylistInfoInputSchema,
  PlaylistInfoOutputSchema,
  RemoveHistoryByPlaylistInputSchema,
  RemoveHistoryItemsInputSchema,
  RemoveHistoryOutputSchema,
  SetWebSettingsInputSchema,
  StatusOutputSchema,
  GetWebSettingsOutputSchema,
  UploadSettingsFileInputSchema,
  UploadSettingsFileOutputSchema,
  VideoInfoInputSchema,
  VideoInfoOutputSchema
} from './schemas'

export const downloaderContract = {
  status: oc.output(StatusOutputSchema),
  videoInfo: oc.input(VideoInfoInputSchema).output(VideoInfoOutputSchema),
  playlist: {
    info: oc.input(PlaylistInfoInputSchema).output(PlaylistInfoOutputSchema),
    download: oc.input(PlaylistDownloadInputSchema).output(PlaylistDownloadOutputSchema)
  },
  downloads: {
    create: oc.input(CreateDownloadInputSchema).output(CreateDownloadOutputSchema),
    list: oc.output(ListDownloadsOutputSchema),
    cancel: oc.input(CancelDownloadInputSchema).output(CancelDownloadOutputSchema)
  },
  history: {
    list: oc.output(ListHistoryOutputSchema),
    removeItems: oc.input(RemoveHistoryItemsInputSchema).output(RemoveHistoryOutputSchema),
    removeByPlaylist: oc
      .input(RemoveHistoryByPlaylistInputSchema)
      .output(RemoveHistoryOutputSchema)
  },
  files: {
    exists: oc.input(FilePathInputSchema).output(FileExistsOutputSchema),
    listDirectories: oc
      .input(DirectoryListInputSchema)
      .output(ListDirectoriesOutputSchema),
    openFile: oc.input(FilePathInputSchema).output(FileOperationOutputSchema),
    openFileLocation: oc.input(FilePathInputSchema).output(FileOperationOutputSchema),
    copyFileToClipboard: oc
      .input(FilePathInputSchema)
      .output(FileOperationOutputSchema),
    deleteFile: oc.input(FilePathInputSchema).output(FileOperationOutputSchema),
    uploadSettingsFile: oc
      .input(UploadSettingsFileInputSchema)
      .output(UploadSettingsFileOutputSchema)
  },
  settings: {
    get: oc.output(GetWebSettingsOutputSchema),
    set: oc.input(SetWebSettingsInputSchema).output(GetWebSettingsOutputSchema)
  },
  book: {
    generate: oc.input(BookGenerateInputSchema).output(BookGenerateOutputSchema),
    status: oc.input(BookStatusInputSchema).output(BookStatusOutputSchema)
  },
  markdown: {
    generate: oc.input(MarkdownGenerateInputSchema).output(MarkdownGenerateOutputSchema),
    status: oc.input(MarkdownStatusInputSchema).output(MarkdownStatusOutputSchema)
  },
  infographic: {
    generate: oc.input(InfographicGenerateInputSchema).output(InfographicGenerateOutputSchema),
    status: oc.input(InfographicStatusInputSchema).output(InfographicStatusOutputSchema)
  }
}
