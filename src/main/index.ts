import { app, BrowserWindow, ipcMain, shell, protocol, dialog } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { CH, type PushEvent } from '../shared/ipc'
import type {
  ComfyRuntimeConfig,
  HardwareReport,
  JobParams,
  Project,
  StageSamplerOptionsMap,
  UpdateInfo
} from '../shared/types'
import { detectGpu, nvidiaVramUsage } from './core/hardware'
import { buildHardwareReport } from './core/presets'
import { makeClient } from './core/comfy'
import { ProjectStore, uid, now } from './core/store'
import { JobManager } from './core/jobs'
import { ComfyRuntime } from './core/comfy-runtime'
import { isUiWorkflow, convertUiToApi, detectWorkflowKind } from './core/workflow-convert'
import { adaptTemplateForGpu } from './core/template-adapt'
import { buildBuiltinTemplates } from './core/builtin-workflows'
import { exportProjectToFile, importProjectFromFile } from './core/project-archive'
import { listMemory, readMemory, writeMemory, appendMemory } from './core/memory'
import { AiAssistant } from './core/ai-assistant'
import { defaultAiConfig, normalizeAiConfig, type AiConfig } from '../shared/ai'
import { mediaFilesOfTrashEntry } from '../shared/trash'
import { Updater } from './core/updater'

let mainWindow: BrowserWindow | null = null
let hardware: HardwareReport | null = null
let hardwarePending: Promise<HardwareReport> | null = null
let store: ProjectStore
let jobs: JobManager
let comfyRuntime: ComfyRuntime
/** 最近一次已知的 ComfyUI 根目录（同步读，供生成时的缺失 LoRA 降级用） */
let lastKnownComfyRoot: string | null = null
const updater = new Updater()
let aiAssistant: AiAssistant
let skillsRoot = ''
let aiConfigFile = ''

// 仅开发模式：开放 CDP 调试端口（打包版绝不开启），供自动化 UI 验证截图用
if (!app.isPackaged) app.commandLine.appendSwitch('remote-debugging-port', '9222')

// 必须在 app ready 前注册自定义协议特权
protocol.registerSchemesAsPrivileged([
  { scheme: 'appmedia', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

function push(payload: PushEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(CH.event, payload)
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#0a0b10',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

function getHardware(): Promise<HardwareReport> {
  if (hardware) return Promise.resolve(hardware)
  if (hardwarePending) return hardwarePending
  hardwarePending = detectGpu().then((gpu) => {
    hardware = buildHardwareReport(gpu)
    return hardware
  })
  return hardwarePending
}

/** 媒体文件扩展名 → MIME（mediaDataUrl 与 appmedia:// 协议共用） */
function mimeOfExt(p: string): string {
  const ext = path.extname(p).toLowerCase()
  return ext === '.png'
    ? 'image/png'
    : ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.gif'
          ? 'image/gif'
          : ext === '.mp4'
            ? 'video/mp4'
            : ext === '.webm'
              ? 'video/webm'
              : 'application/octet-stream'
}

/** 收集一个工程里所有被引用的媒体文件绝对路径（小写、resolve 过），供删除/孤儿清理共用 */
function collectMediaRefs(proj: Project): Set<string> {
  const refs = new Set<string>()
  for (const a of proj.assets ?? []) {
    if (a.coverFile) refs.add(path.resolve(a.coverFile).toLowerCase())
    for (const i of a.images ?? []) if (i) refs.add(path.resolve(i).toLowerCase())
    for (const v of (a as { versions?: { file?: string }[] }).versions ?? []) {
      if (v?.file) refs.add(path.resolve(v.file).toLowerCase())
    }
  }
  for (const s of proj.shots ?? []) {
    for (const o of s.outputs ?? []) if (o?.file) refs.add(path.resolve(o.file).toLowerCase())
    const ref = (s as { refImage?: string }).refImage
    if (ref) refs.add(path.resolve(ref).toLowerCase())
  }
  // 回收站条目仍持有媒体文件（资产图/分镜产物），清理孤儿文件时不能误删
  for (const entry of proj.trash ?? []) {
    for (const f of mediaFilesOfTrashEntry(entry)) refs.add(path.resolve(f).toLowerCase())
  }
  return refs
}

function registerIpc(): void {
  ipcMain.handle(CH.appInfo, () => {
    const userData = app.getPath('userData')
    const projectsDir = path.join(userData, 'projects')
    // MCP server 脚本路径：打包后位于 resources/mcp/server.mjs，开发时在 src/mcp/server.ts
    const mcpScript = app.isPackaged
      ? path.join(process.resourcesPath, 'mcp', 'server.mjs')
      : path.join(app.getAppPath(), 'src', 'mcp', 'server.ts')

    // 打包版：用软件自带的 Electron 作为 Node 运行时（用户无需安装 Node）。
    //   command = 本软件 exe；env.ELECTRON_RUN_AS_NODE=1 让它以纯 Node 模式运行；
    //   args = MCP server 脚本。路径均由运行时推导，换电脑自动适配。
    // 开发版：直接调系统 node 跑 .ts。
    const mcp = app.isPackaged
      ? {
          command: process.execPath,
          args: [mcpScript],
          env: {
            ELECTRON_RUN_AS_NODE: '1',
            JXGF_PROJECTS: projectsDir,
            JXGF_SKILLS: path.join(process.resourcesPath, 'skills')
          },
          script: mcpScript,
          projectsDir,
          httpUrl: 'http://127.0.0.1:17890/mcp',
          httpCommand: process.execPath,
          httpArgs: [mcpScript],
          httpEnv: {
            ELECTRON_RUN_AS_NODE: '1',
            JXGF_MCP_HTTP: '1',
            JXGF_MCP_PORT: '17890',
            JXGF_PROJECTS: projectsDir,
            JXGF_SKILLS: path.join(process.resourcesPath, 'skills')
          },
          note: '无需安装 Node：使用软件自带的运行时'
        }
      : {
          command: 'node',
          args: ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', mcpScript],
          env: { JXGF_PROJECTS: projectsDir, JXGF_SKILLS: path.join(app.getAppPath(), 'skills') },
          script: mcpScript,
          projectsDir,
          httpUrl: 'http://127.0.0.1:17890/mcp',
          httpCommand: 'node',
          httpArgs: ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', mcpScript],
          httpEnv: {
            JXGF_MCP_HTTP: '1',
            JXGF_MCP_PORT: '17890',
            JXGF_PROJECTS: projectsDir,
            JXGF_SKILLS: path.join(app.getAppPath(), 'skills')
          },
          note: '开发模式：使用系统 Node 运行 TypeScript 源码'
        }

    return {
      name: '镜序工坊',
      version: app.getVersion(),
      packaged: app.isPackaged,
      userData,
      platform: process.platform,
      mcp
    }
  })

  ipcMain.handle(CH.hardwareDetect, () => getHardware())

  ipcMain.handle(CH.comfyStatus, async (_e, settings) => {
    const project = store.getCurrent()
    const s = settings ?? project?.settings.comfy ?? { host: '127.0.0.1', port: 8188, protocol: 'http' }
    const client = makeClient(s)
    // 并行拉取，避免多次请求串行叠加拖慢状态刷新
    const [stats, q, vram] = await Promise.all([client.systemStats(), client.queueStatus(), nvidiaVramUsage()])
    if (stats.online) {
      stats.queueRemaining = q.queueRemaining
      stats.queueRunning = q.queueRunning
    }
    // ComfyUI 在 cudaMallocAsync 下 vram_free/torch_vram_* 会上报 0（假满载）。
    // 用 nvidia-smi 的真实占用覆盖，保证显存进度条显示真实值。
    if (vram && stats.gpu) {
      stats.gpu.vramTotal = vram.totalMB * 1024 * 1024
      stats.gpu.vramFree = Math.max(0, vram.totalMB - vram.usedMB) * 1024 * 1024
    }
    return stats
  })

  ipcMain.handle(CH.comfyTest, async (_e, settings) => {
    const project = store.getCurrent()
    const s = settings ?? project?.settings.comfy ?? { host: '127.0.0.1', port: 8188, protocol: 'http' }
    const stats = await makeClient(s).systemStats()
    return {
      ok: stats.online,
      version: stats.version,
      error: stats.online ? null : '无法连接 ComfyUI，请确认已启动且地址正确'
    }
  })

  // 各生成阶段的采样器/调度器可选清单（从本机 ComfyUI object_info 拉真实白名单，60s 缓存）。
  // UI 据此渲染下拉框，从源头杜绝手填非法值导致的 value_not_in_list。
  let stageSamplerCache: { at: number; data: StageSamplerOptionsMap } | null = null
  ipcMain.handle(CH.comfyStageSamplers, async () => {
    if (stageSamplerCache && Date.now() - stageSamplerCache.at < 60_000) return stageSamplerCache.data
    const project = store.getCurrent()
    const s = project?.settings.comfy ?? { host: '127.0.0.1', port: 8188, protocol: 'http' }
    const base = `${s.protocol}://${s.host}:${s.port}`
    const info = (await (await fetch(`${base}/object_info`, { signal: AbortSignal.timeout(15000) })).json()) as Record<
      string,
      { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } }
    >
    const combo = (nodeType: string, field: string): string[] => {
      const spec = {
        ...(info[nodeType]?.input?.required ?? {}),
        ...(info[nodeType]?.input?.optional ?? {})
      }[field]
      const t = Array.isArray(spec) ? spec[0] : spec
      return Array.isArray(t) ? t.map(String) : []
    }
    const ksType = info['KSamplerAdvanced'] ? 'KSamplerAdvanced' : info['KSampler'] ? 'KSampler' : null
    const firstSamplers = ksType ? combo(ksType, 'sampler_name') : []
    const firstSchedulers = ksType ? combo(ksType, 'scheduler') : []
    const hasMm = Boolean(info['BanZhang_MMH3_Upscale'])
    const mmSamplers = hasMm ? combo('BanZhang_MMH3_Upscale', '采样器') : firstSamplers
    const mmSchedulers = hasMm ? combo('BanZhang_MMH3_Upscale', '调度器') : firstSchedulers
    const data: StageSamplerOptionsMap = {
      first: { samplers: firstSamplers, schedulers: firstSchedulers },
      second: { samplers: mmSamplers, schedulers: mmSchedulers },
      third: { samplers: mmSamplers, schedulers: mmSchedulers },
      superRes: {
        samplers: [...new Set([...firstSamplers, ...mmSamplers])],
        schedulers: [...new Set([...firstSchedulers, ...mmSchedulers])]
      }
    }
    stageSamplerCache = { at: Date.now(), data }
    return data
  })

  // ---- ComfyUI 连接与运行时（只保留连接相关，不提供下载/安装）----
  ipcMain.handle(CH.comfyRuntimeStatus, () => comfyRuntime.status())
  ipcMain.handle(CH.comfyRuntimeStart, () => comfyRuntime.start())
  ipcMain.handle(CH.comfyRuntimeStop, () => comfyRuntime.stop())
  ipcMain.handle(CH.comfyRuntimeSetConfig, (_e, cfg: ComfyRuntimeConfig) => comfyRuntime.setConfig(cfg))

  ipcMain.handle(CH.projectList, () => store.list())
  /** 把内置图片/视频工作流补进项目模板（按 name 去重，缺则补）。跟随软件走，无需手动导入。 */
  async function seedBuiltinTemplates(project: Project): Promise<void> {
    try {
      const added = buildBuiltinTemplates(project.templates, uid, now)
      if (added.length === 0) return
      // 按本机显存适配后加入
      const hw = await getHardware()
      for (const tpl of added) tpl.apiJson = adaptTemplateForGpu(tpl.apiJson, hw.gpu)
      project.templates.push(...added)
      await store.flush()
    } catch {
      // 内置工作流加载失败不阻断项目打开
    }
  }

  ipcMain.handle(CH.projectCreate, async (_e, name: string) => {
    const project = await store.create(name)
    await seedBuiltinTemplates(project)
    return project
  })
  ipcMain.handle(CH.projectOpen, async (_e, id: string) => {
    const project = await store.open(id)
    // 老项目/空项目没有模板时补内置工作流（否则生成时会报「没有工作流」）
    await seedBuiltinTemplates(project)
    // 打开工程时清一次孤儿媒体文件（没被任何资产/分镜引用的旧图）
    void cleanupOrphansNow()
    // 注意：不再在打开工程时改写并持久化模板参数（显存适配 / LoRA 降级 / 重置作者原配）。
    // 那些降级现在只在「生成时」作用于工作流副本（见 jobs.ts），绝不碰用户存下来的模板——
    // 之前每次打开都静默改调度器/LoRA 强度/放大倍数并写回，会把用户手动调过的参数洗掉。
    // 仅补齐缺失的内置工作流（老项目可跑起来用），这一步只增不改。
    return project
  })
  ipcMain.handle(CH.projectSave, (_e, project: Project) => store.save(project))

  // ---- 工程生命周期：改名 / 删除 / 复制（都在主进程做路径安全校验）----
  ipcMain.handle(CH.projectRename, async (_e, payload: { id: string; name: string }) => {
    if (!payload?.id) throw new Error('缺少工程 id')
    return store.rename(payload.id, payload.name)
  })
  ipcMain.handle(CH.projectDelete, async (_e, payload: { id: string }) => {
    if (!payload?.id) throw new Error('缺少工程 id')
    const id = payload.id
    // 顺序很重要：先让队列放弃这个工程（取消排队/在跑任务、阻止产物归档回已删目录），再删目录。
    // 否则在跑任务收尾时会用 mediaDirFor(id) 把刚删掉的目录重新建出来。
    const active = jobs.activeCountForProject(id)
    const dropped = jobs.dropProject(id)
    await store.remove(id)
    if (dropped.cancelled > 0) {
      // 残留窄窗口：删除瞬间若有下载正在写文件，目录可能被重建 —— 后台再静默补删两轮
      const again = async (ms: number): Promise<void> => {
        await new Promise((r) => setTimeout(r, ms))
        await store.purgeIfExists(id).catch(() => undefined)
      }
      void again(1500)
        .then(() => again(4000))
        .catch(() => undefined)
    }
    return { ok: true, active, cancelled: dropped.cancelled, removed: dropped.removed }
  })
  ipcMain.handle(CH.projectDuplicate, async (_e, payload: { id: string; name?: string }) => {
    if (!payload?.id) throw new Error('缺少工程 id')
    return store.duplicate(payload.id, payload.name)
  })
  ipcMain.handle(CH.projectTrashList, () => store.listTrash())
  ipcMain.handle(CH.projectTrashRestore, async (_e, trashId: string) => {
    if (!trashId) throw new Error('缺少回收站条目 id')
    return store.restoreTrash(trashId)
  })
  ipcMain.handle(CH.projectTrashPurge, async (_e, trashId: string) => {
    if (!trashId) throw new Error('缺少回收站条目 id')
    await store.purgeTrash(trashId)
    return { ok: true }
  })
  // 返回主进程当前项目的深拷贝：渲染层 persistProject 用它做 base，
  // 避免用旧快照覆盖主进程 side-effect 写入（如生成完成后写回的 shot.outputs）
  ipcMain.handle(CH.projectGetCurrent, () => store.snapshot())

  ipcMain.handle(
    CH.projectImportTemplate,
    async (_e, payload: { name: string; kind?: 'image' | 'video'; apiJson: unknown }) => {
      const project = store.getCurrent()
      if (!project) throw new Error('请先打开一个项目')
      const name = String(payload?.name ?? '').trim()
      if (!name) throw new Error('工作流名称不能为空')
      if (project.templates.some((t) => t.name === name)) throw new Error('已存在同名工作流模板')
      if (!payload?.apiJson || typeof payload.apiJson !== 'object') throw new Error('工作流 JSON 内容无效')
      let apiJson: unknown = payload.apiJson

      // 如果是 UI 格式（含 nodes/links），自动转 API 格式
      if (isUiWorkflow(payload.apiJson)) {
        apiJson = await convertUiToApi(payload.apiJson, project.settings.comfy)
      }

      // 按本机显存自动降级放大节点（6GB 卡不加载 12GB 放大模型，否则必然 OOM）
      const hw = await getHardware()
      apiJson = adaptTemplateForGpu(apiJson, hw.gpu)

      const kind = payload.kind ?? detectWorkflowKind(apiJson as Record<string, { class_type: string }>)

      const template = {
        id: uid('tpl_'),
        name,
        kind,
        apiJson,
        mapping: { version: 1 },
        createdAt: now()
      }
      project.templates.push(template)
      await store.flush()
      return template
    }
  )

  // ---- 整个工程导出 / 导入（含全部媒体文件）----
  ipcMain.handle(CH.projectExport, async (_e, payload: { id: string }) => {
    const projects = await store.list()
    const meta = projects.find((p) => p.id === payload.id)
    if (!meta) throw new Error('工程不存在')
    // 导出可能作用于非当前工程；store.open 会切换 current，务必记住原本的工程并在结束时恢复，
    // 否则渲染层的 project 与主进程 current 错位，之后 persistProject 会写到错误的工程。
    const originalId = store.getCurrent()?.id
    const switched = originalId !== payload.id
    const project = switched ? await store.open(payload.id) : store.getCurrent()!
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const safe = (meta.name || '工程').replace(/[\\/:*?"<>|]/g, '_')
    let out: Awaited<ReturnType<typeof exportProjectToFile>>
    try {
      const res = await dialog.showSaveDialog(win!, {
        title: '导出整个工程',
        defaultPath: path.join(app.getPath('documents'), `${safe}.jxproj`),
        filters: [{ name: '镜序工坊工程包', extensions: ['jxproj'] }]
      })
      if (res.canceled || !res.filePath) return { cancelled: true }
      out = await exportProjectToFile(project, res.filePath)
    } finally {
      // 无论导出成功/取消/失败，都把当前工程恢复成导出前的那个
      if (switched && originalId) await store.open(originalId)
    }
    return { ok: true, ...out }
  })

  ipcMain.handle(CH.projectImport, async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const res = await dialog.showOpenDialog(win!, {
      title: '导入工程包',
      properties: ['openFile'],
      filters: [{ name: '镜序工坊工程包', extensions: ['jxproj', 'zip'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return { cancelled: true }
    const existing = (await store.list()).map((p) => p.name)
    const r = await importProjectFromFile(res.filePaths[0], path.join(app.getPath('userData'), 'projects'), existing)
    const opened = await store.open(r.project.id)
    return { ok: true, project: opened, mediaCount: r.mediaCount }
  })

  // ---- 成片监视器 / 时间轴：整片视图 + 波形 ----
  ipcMain.handle(CH.cglideBase, async () => {
    const project = store.getCurrent()
    if (!project) return 'http://127.0.0.1:8188'
    return makeClient(project.settings.comfy).baseUrl()
  })
  ipcMain.handle(CH.cglideFilmSummary, async (_e, payload: { name: string }) => {
    const project = store.getCurrent()
    if (!project) throw new Error('请先打开一个项目')
    try {
      return await makeClient(project.settings.comfy).filmSummary(payload.name)
    } catch (err) {
      return { error: String((err as Error).message ?? err) }
    }
  })
  ipcMain.handle(CH.cglideExportWholeFilm, async (_e, payload: { name: string }) => {
    const project = store.getCurrent()
    if (!project) throw new Error('请先打开一个项目')
    try {
      return await makeClient(project.settings.comfy).exportWholeFilm(payload.name)
    } catch (err) {
      return { error: String((err as Error).message ?? err) }
    }
  })
  ipcMain.handle(CH.cglideJoinWaveform, async (_e, payload: { video: string; bins?: number }) => {
    const project = store.getCurrent()
    if (!project) throw new Error('请先打开一个项目')
    try {
      return await makeClient(project.settings.comfy).joinWaveform(payload.video, payload.bins ?? 1200)
    } catch (err) {
      return { error: String((err as Error).message ?? err) }
    }
  })

  // ---- H3 续拍存档：查某一段当前版本的 cont 路径（潜空间续写用）----
  ipcMain.handle(CH.h3ChainCont, async (_e, payload: { name: string; shot: string }) => {
    const project = store.getCurrent()
    if (!project) throw new Error('请先打开一个项目')
    const client = makeClient(project.settings.comfy)
    try {
      const summary = await client.chainSummary(payload.name)
      const clip = summary.clips.find((c) => c.shot === payload.shot)
      if (!clip) return { error: '档案里还没有这一段（先跑一次这一段）' }
      const cont = await client.chainCont(payload.name, clip.id)
      return { ...cont, cid: clip.id, take: clip.current_take ?? cont.take }
    } catch (err) {
      return { error: String((err as Error).message ?? err) }
    }
  })

  // ---- 记忆库 ----
  ipcMain.handle(CH.memoryList, () => {
    if (!store.getCurrent()) throw new Error('请先打开一个项目')
    return listMemory(store.memoryDir())
  })
  ipcMain.handle(CH.memoryRead, (_e, key: string) => {
    if (!store.getCurrent()) throw new Error('请先打开一个项目')
    return readMemory(store.memoryDir(), key)
  })
  ipcMain.handle(CH.memoryWrite, (_e, key: string, content: string) => {
    if (!store.getCurrent()) throw new Error('请先打开一个项目')
    return writeMemory(store.memoryDir(), key, content)
  })
  ipcMain.handle(CH.memoryAppend, (_e, key: string, text: string) => {
    if (!store.getCurrent()) throw new Error('请先打开一个项目')
    return appendMemory(store.memoryDir(), key, text)
  })

  // ---- AI 助手 ----
  const loadAiConfig = (): AiConfig => {
    try {
      return normalizeAiConfig(JSON.parse(fs.readFileSync(aiConfigFile, 'utf8')))
    } catch {
      return defaultAiConfig()
    }
  }
  ipcMain.handle(CH.aiGetConfig, () => loadAiConfig())
  ipcMain.handle(CH.aiSetConfig, (_e, cfg: AiConfig) => {
    const normalized = normalizeAiConfig(cfg)
    try {
      fs.writeFileSync(aiConfigFile, JSON.stringify(normalized, null, 2), 'utf8')
    } catch {
      // ignore
    }
    return normalized
  })
  ipcMain.handle(CH.aiListModels, async (_e, providerId?: string) => {
    const cfg = loadAiConfig()
    const provider = providerId
      ? cfg.providers.find((p) => p.id === providerId)
      : (cfg.providers.find((p) => p.id === cfg.activeProviderId) ?? cfg.providers[0])
    if (!provider) return { ok: false, models: [], message: '没有可用的接口配置' }
    return aiAssistant.listModels(provider)
  })

  ipcMain.handle(CH.aiTest, async (_e, providerId?: string) => {
    const cfg = loadAiConfig()
    const provider = providerId
      ? cfg.providers.find((p) => p.id === providerId)
      : (cfg.providers.find((p) => p.id === cfg.activeProviderId) ?? cfg.providers[0])
    if (!provider) return { ok: false, message: '没有可测试的接口配置' }
    return aiAssistant.testProvider(provider)
  })

  ipcMain.handle(CH.aiChat, async (_e, payload: { messages: { role: 'user' | 'assistant'; content: string }[] }) => {
    const cfg = loadAiConfig()
    const provider = cfg.providers.find((p) => p.id === cfg.activeProviderId) ?? cfg.providers[0]
    try {
      const res = await aiAssistant.chat(provider, payload.messages ?? [], (e) => {
        if (e.type === 'status') push({ type: 'ai:status', text: String(e.text ?? '') })
        else if (e.type === 'tool')
          push({
            type: 'ai:tool',
            name: String(e.name),
            args: (e.args as Record<string, unknown>) ?? {},
            summary: e.summary ? String(e.summary) : undefined
          })
      })
      if (res.changed) await store.flush()
      push({ type: 'ai:done', changed: res.changed })
      return res
    } catch (err) {
      push({ type: 'ai:error', message: String((err as Error).message ?? err) })
      throw err
    }
  })

  // 从剧本文本提取角色资产（只返回清单，不写工程；由界面让用户确认后再创建）
  ipcMain.handle(CH.aiExtractCharacters, async (_e, payload: { text: string }) => {
    const cfg = loadAiConfig()
    const provider = cfg.providers.find((p) => p.id === cfg.activeProviderId) ?? cfg.providers[0]
    return aiAssistant.extractCharacters(provider, String(payload?.text ?? ''))
  })

  // 中断正在进行的 AI 对话（渲染层「停止」按钮）。chat() 取消后返回 cancelled:true，不会当成错误。
  ipcMain.handle(CH.aiCancel, () => aiAssistant.cancel())

  // 本地图片/视频读取成 data URL（供渲染进程预览，避开 file:// 安全限制）。
  // 视频走 base64 会放大 1.33 倍，限制 200MB 防止内存爆炸（更大文件请走 appmedia:// 流式）。
  ipcMain.handle(CH.mediaDataUrl, async (_e, p: string) => {
    try {
      const stat = await fsp.stat(p)
      if (stat.size > 200 * 1024 * 1024) return null
      const buf = await fsp.readFile(p)
      const mime = mimeOfExt(p)
      return `data:${mime};base64,${buf.toString('base64')}`
    } catch {
      return null
    }
  })

  // 导出成片：把一个已生成的成片文件另存到用户指定位置。
  // 时间轴「导出成片」用 —— 直接复制本地成片，不做二次编码（保留原画质）。
  ipcMain.handle(CH.filmExport, async (_e, payload: { source: string; suggestedName: string }) => {
    try {
      const src = path.resolve(payload.source)
      const stat = await fsp.stat(src).catch(() => null)
      if (!stat || !stat.isFile()) return { ok: false, error: '成片文件不存在' }
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const ext = path.extname(src) || '.mp4'
      const safe = (payload.suggestedName || '成片').replace(/[\\/:*?"<>|]/g, '_')
      const res = await dialog.showSaveDialog(win!, {
        title: '导出成片',
        defaultPath: path.join(app.getPath('videos'), `${safe}${ext}`),
        filters: [{ name: '视频', extensions: [ext.replace('.', '')] }]
      })
      if (res.canceled || !res.filePath) return { cancelled: true }
      await fsp.copyFile(src, res.filePath)
      return { ok: true, outPath: res.filePath }
    } catch (err) {
      return { ok: false, error: String((err as Error).message ?? err) }
    }
  })

  // 删除媒体文件（物理删除）。
  //
  // 为什么不能只看内存里的当前工程：渲染层刚保存完就立刻调用这里，而主进程的
  // `store.getCurrent()` 与磁盘上的 project.json 之间存在时序/缓存差异时，
  // 旧快照里还留着这张图 → 被判成「仍被引用」→ 静默不删，下次打开又出现。
  // 所以这里**以磁盘上的 project.json 为准**，并且扫描全部工程；
  // 只有确实没有任何工程引用它，才物理删除。删除失败会重试（杀毒/缩略图占用）。
  ipcMain.handle(CH.mediaDeleteFile, async (_e, p: string) => {
    try {
      if (!p) return { deleted: false, reason: '没有文件路径' }
      const abs = path.resolve(p)
      const key = abs.toLowerCase()
      const projectsDir = path.join(app.getPath('userData'), 'projects')

      // 扫描所有工程（磁盘为准），确认没有别的地方还在用这个文件
      let usedBy = ''
      let entries: string[] = []
      try {
        entries = (await fsp.readdir(projectsDir, { withFileTypes: true }))
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
      } catch {
        entries = []
      }
      for (const dir of entries) {
        const file = path.join(projectsDir, dir, 'project.json')
        try {
          const raw = await fsp.readFile(file, 'utf8')
          const proj = JSON.parse(raw) as Project
          if (collectMediaRefs(proj).has(key)) {
            usedBy = proj.name || dir
            break
          }
        } catch {
          continue
        }
      }
      if (usedBy) return { deleted: false, reason: `该文件仍被「${usedBy}」使用` }

      // 物理删除（重试，处理缩略图/杀毒/预览的短暂占用）
      let lastErr = ''
      for (let i = 0; i < 8; i++) {
        try {
          // 先清除只读属性（个别来源的图片带只读位，Windows 下 rm 会失败）
          try {
            await fsp.chmod(abs, 0o666)
          } catch {
            /* 忽略：不存在或无需改 */
          }
          await fsp.rm(abs, { force: true })
          if (!fs.existsSync(abs)) return { deleted: true }
        } catch (err) {
          lastErr = String((err as Error).message ?? err)
        }
        await new Promise((r) => setTimeout(r, 300))
      }
      if (!fs.existsSync(abs)) return { deleted: true }
      return { deleted: false, reason: lastErr || '文件仍存在（可能被其它程序占用）' }
    } catch (err) {
      return { deleted: false, reason: String((err as Error).message ?? err) }
    }
  })

  // 清理当前工程 media/ 里「没有任何引用」的孤儿文件（生成中断、改名残留等）。
  // 只删 10 分钟以前的，避免和正在下载/写入的生成任务抢文件。
  const cleanupOrphansNow = async (): Promise<{ removed: number }> => {
    const project = store.getCurrent()
    if (!project) return { removed: 0 }
    const media = store.mediaDir()
    const refs = collectMediaRefs(project)
    let removed = 0
    let list: string[] = []
    try {
      list = await fsp.readdir(media)
    } catch {
      return { removed: 0 }
    }
    const cutoff = Date.now() - 10 * 60 * 1000
    for (const name of list) {
      const abs = path.join(media, name)
      if (refs.has(path.resolve(abs).toLowerCase())) continue
      try {
        const st = await fsp.stat(abs)
        if (!st.isFile() || st.mtimeMs > cutoff) continue
        await fsp.rm(abs, { force: true })
        removed += 1
      } catch {
        continue
      }
    }
    return { removed }
  }

  ipcMain.handle(CH.mediaCleanupOrphans, async () => {
    try {
      return await cleanupOrphansNow()
    } catch (err) {
      return { removed: 0, error: String((err as Error).message ?? err) }
    }
  })

  // 选择本地图片并复制到当前工程 media/，返回绝对路径供资产页创建资产或追加版本
  ipcMain.handle(CH.mediaImportImages, async () => {
    const project = store.getCurrent()
    if (!project) throw new Error('请先打开一个项目')
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const res = await dialog.showOpenDialog(win!, {
      title: '导入本地图片为资产',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return { cancelled: true, files: [] }
    const allowed = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'])
    const media = store.mediaDirFor(project.id)
    await fsp.mkdir(media, { recursive: true })
    const files: { file: string; name: string }[] = []
    for (const src of res.filePaths.slice(0, 50)) {
      const ext = path.extname(src).toLowerCase()
      if (!allowed.has(ext)) continue
      const dest = path.join(media, `import-${uid('img_')}${ext}`)
      await fsp.copyFile(src, dest)
      files.push({ file: dest, name: path.basename(src, path.extname(src)) })
    }
    if (files.length === 0) throw new Error('没有可导入的图片文件（支持 png / jpg / jpeg / webp / bmp / gif）')
    return { cancelled: false, files }
  })

  ipcMain.handle(CH.jobGenerate, (_e, params: JobParams) => jobs.enqueue(params))
  ipcMain.handle(CH.jobList, () => jobs.list())
  ipcMain.handle(CH.jobCancel, (_e, jobId: string) => jobs.cancel(jobId))
  ipcMain.handle(CH.jobRetry, (_e, jobId: string) => jobs.retry(jobId))
  // 清除已完成 / 已取消的历史记录（队列页「清除已完成」）
  ipcMain.handle(CH.jobClearFinished, () => jobs.clearFinished())

  ipcMain.handle(CH.updateInfo, () => updater.getInfo())
  ipcMain.handle(CH.updateCheck, () => updater.check())
  ipcMain.handle(CH.updateDownload, () => updater.download())
  ipcMain.handle(CH.updateInstall, () => updater.quitAndInstall())

  ipcMain.handle(CH.shellOpenPath, (_e, p: string) => shell.openPath(p))
}

app.whenReady().then(() => {
  // 自定义协议：本地图片/视频预览（避开 file:// 的 web 安全限制，支持中文路径）
  // 用法：appmedia:///C:/path/to/file.png  → 读取该绝对路径文件
  protocol.handle('appmedia', async (request) => {
    try {
      const u = new URL(request.url)
      let p = decodeURIComponent(u.pathname)
      if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1) // /C:/foo -> C:/foo
      const buf = await fsp.readFile(p)
      const mime = mimeOfExt(p)
      return new Response(new Uint8Array(buf), { headers: { 'content-type': mime, 'cache-control': 'no-cache' } })
    } catch (err) {
      return new Response(`not found: ${String((err as Error).message ?? err)}`, { status: 404 })
    }
  })

  store = new ProjectStore(path.join(app.getPath('userData'), 'projects'))
  void store.init()

  comfyRuntime = new ComfyRuntime(path.join(app.getPath('userData'), 'runtime'))
  comfyRuntime.on('state', (state) => push({ type: 'comfy:runtime', state }))
  // 启动时异步读一次 root 缓存（provider 需同步返回，不能每次 await status()）
  void comfyRuntime
    .status()
    .then((st) => {
      if (st.root) lastKnownComfyRoot = st.root
    })
    .catch(() => undefined)

  // AI 助手：内置技能目录 + 全局 AI 配置
  skillsRoot = app.isPackaged ? path.join(process.resourcesPath, 'skills') : path.join(app.getAppPath(), 'skills')
  aiConfigFile = path.join(app.getPath('userData'), 'ai-config.json')
  aiAssistant = new AiAssistant(store, skillsRoot)

  jobs = new JobManager(
    store,
    (type, payload) => {
      push({ type, ...(payload as Record<string, unknown>) } as PushEvent)
    },
    () => {
      const root = lastKnownComfyRoot
      if (!root) return null
      return fs.existsSync(path.join(root, 'ComfyUI', 'models'))
        ? path.join(root, 'ComfyUI', 'models')
        : path.join(root, 'models')
    }
  )

  // 队列持久化：全局 jobs.json（任务跨工程，不是每个工程一份）。
  // 启动即同步读盘恢复历史；上次没跑完的任务标记为「软件重启，任务已中断」，由用户手动重试。
  jobs.initPersistence(path.join(app.getPath('userData'), 'jobs.json'))

  updater.setEmitter((payload) => push(payload))

  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  // 启动后静默检查一次更新（仅打包版本有效）
  setTimeout(() => void updater.check(), 5000)

  // 启动后只检测本机是否已装 ComfyUI 并推送状态，不自动拉起。
  // ComfyUI 的启动/停止由用户决定：设置页或左下角状态卡片手动操作。
  // 这样软件与 ComfyUI 生命周期解耦，避免抢占 GPU / 端口 / 缓存。
  setTimeout(() => {
    void (async () => {
      try {
        const found = await comfyRuntime.autoDetect()
        if (!found) return
        const st = await comfyRuntime.status()
        if (st.root) lastKnownComfyRoot = st.root
        push({ type: 'comfy:runtime', state: st })
      } catch {
        // 忽略
      }
    })()
  }, 1500)
})

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

// 退出前必须等待未落盘的改动写完，否则关闭瞬间的保存会丢失。
// flush 内部串行排队，等待它即可保证最后一次快照写盘完成。
let quitting = false
app.on('before-quit', (event) => {
  if (!store || quitting) return
  event.preventDefault()
  quitting = true
  void store.flush().finally(() => app.quit())
})

app.on('window-all-closed', () => {
  // 走 app.quit() 触发 before-quit，等落盘完成后再真正退出（保持原有「关窗即退出」行为）
  app.quit()
})

export type { UpdateInfo }
