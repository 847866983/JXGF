/**
 * IPC 通道常量。主进程、preload、渲染进程统一从这里引用，
 * 避免魔法字符串散落各处。
 */
export const CH = {
  appInfo: 'app:info',
  hardwareDetect: 'hardware:detect',
  comfyStatus: 'comfy:status',
  comfyTest: 'comfy:test',
  comfyStageSamplers: 'comfy:stage-samplers',
  comfyRuntimeStatus: 'runtime:status',
  comfyRuntimeStart: 'runtime:start',
  comfyRuntimeStop: 'runtime:stop',
  comfyRuntimeSetConfig: 'runtime:set-config',
  projectList: 'project:list',
  projectOpen: 'project:open',
  projectCreate: 'project:create',
  projectSave: 'project:save',
  projectGetCurrent: 'project:get-current',
  projectExport: 'project:export',
  projectImport: 'project:import',
  projectImportTemplate: 'project:import-template',
  projectRename: 'project:rename',
  projectDelete: 'project:delete',
  projectDuplicate: 'project:duplicate',
  projectTrashList: 'project:trash-list',
  projectTrashRestore: 'project:trash-restore',
  projectTrashPurge: 'project:trash-purge',
  h3ChainCont: 'h3:chain-cont',
  cglideFilmSummary: 'cglide:film-summary',
  cglideExportWholeFilm: 'cglide:export-whole-film',
  cglideJoinWaveform: 'cglide:join-waveform',
  cglideBase: 'cglide:base',
  memoryList: 'memory:list',
  memoryRead: 'memory:read',
  memoryWrite: 'memory:write',
  memoryAppend: 'memory:append',
  aiGetConfig: 'ai:get-config',
  aiSetConfig: 'ai:set-config',
  aiChat: 'ai:chat',
  aiCancel: 'ai:cancel',
  aiExtractCharacters: 'ai:extract-characters',
  aiTest: 'ai:test',
  aiListModels: 'ai:list-models',
  mediaDataUrl: 'media:data-url',
  filmExport: 'film:export',
  mediaDeleteFile: 'media:delete-file',
  mediaCleanupOrphans: 'media:cleanup-orphans',
  mediaImportImages: 'media:import-images',
  jobGenerate: 'job:generate',
  jobList: 'job:list',
  jobCancel: 'job:cancel',
  jobRetry: 'job:retry',
  jobClearFinished: 'job:clear-finished',
  updateCheck: 'update:check',
  updateDownload: 'update:download',
  updateInstall: 'update:install',
  updateInfo: 'update:info',
  shellOpenPath: 'shell:open-path',
  event: 'event:push'
} as const

export type IpcChannel = (typeof CH)[keyof typeof CH]

/** 主进程 -> 渲染进程 推送事件负载 */
export type PushEvent =
  | { type: 'job:updated'; job: import('./types').JobInfo; project?: import('./types').Project }
  | { type: 'job:progress'; jobId: string; progress: number; node?: string }
  | { type: 'comfy:status'; status: import('./types').ComfySystemStats }
  | { type: 'update:state'; info: import('./types').UpdateInfo }
  | { type: 'comfy:runtime'; state: import('./types').ComfyRuntimeState }
  | { type: 'ai:status'; text: string }
  | { type: 'ai:tool'; name: string; args: Record<string, unknown>; summary?: string }
  | { type: 'ai:done'; changed: boolean }
  | { type: 'ai:error'; message: string }
