import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import {
  Copy,
  Download,
  FileJson,
  FolderOpen,
  Pencil,
  Play,
  Plug,
  RefreshCw,
  RotateCw,
  Save,
  ShieldCheck,
  Square,
  Trash2,
  Upload
} from 'lucide-react'
import type { ComfySettings, Template } from '@shared/types'
import { useApp } from '../store/app'
import { PageHeader } from '../components/ui'
import { NodeCatalogPanel } from '../components/NodeCatalogPanel'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { persistProject } from '../components/mutate'

const DEFAULT_COMFY: ComfySettings = { host: '127.0.0.1', port: 8188, protocol: 'http' }

export default function Settings(): React.JSX.Element {
  const comfy = useApp((s) => s.comfy)
  const comfyRuntime = useApp((s) => s.comfyRuntime)
  const refreshComfyRuntime = useApp((s) => s.refreshComfyRuntime)
  const update = useApp((s) => s.update)
  const project = useApp((s) => s.project)
  const refreshComfy = useApp((s) => s.refreshComfy)
  const testComfy = useApp((s) => s.testComfy)
  const saveProject = useApp((s) => s.saveProject)
  const loadUpdate = useApp((s) => s.loadUpdate)
  const pushNotice = useApp((s) => s.pushNotice)

  const saved = project?.settings.comfy ?? DEFAULT_COMFY
  const [host, setHost] = useState(saved.host)
  const [port, setPort] = useState(String(saved.port))
  const [protocol, setProtocol] = useState<'http' | 'https'>(saved.protocol)
  const [savedFlag, setSavedFlag] = useState(false)
  /** ComfyUI 运行时：根目录 / 端口 / 操作忙碌 / 错误提示 */
  const [runtimeRoot, setRuntimeRoot] = useState('')
  const [runtimePort, setRuntimePort] = useState('8188')
  const [runtimeBusy, setRuntimeBusy] = useState(false)
  const [runtimeError, setRuntimeError] = useState<string | null>(null)
  // 运行时状态变化时同步输入框（首次 / 启动停止后）
  useEffect(() => {
    if (!comfyRuntime) return
    setRuntimeRoot(comfyRuntime.root ?? '')
    setRuntimePort(String(comfyRuntime.port ?? 8188))
  }, [comfyRuntime?.root, comfyRuntime?.port])
  const [testResult, setTestResult] = useState<{ ok: boolean; version: string; error: string | null } | null>(null)
  const [checking, setChecking] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [mcp, setMcp] = useState<{
    command: string
    args: string[]
    env: Record<string, string>
    script: string
    projectsDir: string
    note: string
    httpUrl?: string
    httpCommand?: string
    httpArgs?: string[]
    httpEnv?: Record<string, string>
  } | null>(null)
  const [copied, setCopied] = useState(false)
  const [copiedHttp, setCopiedHttp] = useState(false)
  const [dataDir, setDataDir] = useState('')
  const [tplBusy, setTplBusy] = useState(false)
  const [renamingTplId, setRenamingTplId] = useState<string | null>(null)
  const tplRenameCancelled = useRef(false)
  const tplFileRef = useRef<HTMLInputElement>(null)
  const [pendingDeleteTpl, setPendingDeleteTpl] = useState<Template | null>(null)
  const [pendingOrphan, setPendingOrphan] = useState(false)
  const [maintenanceBusy, setMaintenanceBusy] = useState(false)

  useEffect(() => {
    void window.api.appInfo().then((info) => {
      setMcp(info.mcp)
      setDataDir(info.userData)
    })
  }, [])

  useEffect(() => {
    setHost(saved.host)
    setPort(String(saved.port))
    setProtocol(saved.protocol)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id])

  useEffect(() => {
    void refreshComfy()
    void loadUpdate()
  }, [refreshComfy, loadUpdate])

  const runTest = (): void => {
    setTestResult(null)
    void testComfy({ host: host.trim() || '127.0.0.1', port: Number(port) || 8188, protocol }).then(setTestResult)
  }

  const saveComfy = async (): Promise<void> => {
    // 基于主进程最新快照改，避免闭包里的旧 project 整份覆盖掉后台写回的产物
    const latest = await window.api.projectGetCurrent()
    if (!latest) return
    const next = {
      ...latest,
      settings: {
        ...latest.settings,
        comfy: { host: host.trim() || '127.0.0.1', port: Number(port) || 8188, protocol }
      }
    }
    await saveProject(next)
    setSavedFlag(true)
    setTimeout(() => setSavedFlag(false), 2000)
  }

  /** 保存 ComfyUI 根目录 / 端口（runtime.json，独立于连接配置） */
  const saveRuntimeConfig = async (): Promise<void> => {
    setRuntimeError(null)
    try {
      const st = await window.api.comfyRuntimeSetConfig({
        root: runtimeRoot.trim() || null,
        port: Number(runtimePort) || 8188,
        python: null
      })
      await refreshComfyRuntime()
      // 让"测试连接/生成"用的端口与运行时端口保持一致
      if (String(st.port) !== port) {
        setPort(String(st.port))
        await window.api.projectGetCurrent().then(async (latest) => {
          if (!latest) return
          await saveProject({
            ...latest,
            settings: { ...latest.settings, comfy: { ...latest.settings.comfy, port: st.port } }
          })
        })
      }
      setSavedFlag(true)
      setTimeout(() => setSavedFlag(false), 2000)
    } catch (err) {
      setRuntimeError(`保存路径失败：${String((err as Error).message ?? err)}`)
    }
  }

  const startRuntime = async (): Promise<void> => {
    setRuntimeBusy(true)
    setRuntimeError(null)
    try {
      await window.api.comfyRuntimeStart()
      await refreshComfyRuntime()
      await refreshComfy()
    } catch (err) {
      setRuntimeError(`启动失败：${String((err as Error).message ?? err)}`)
    } finally {
      setRuntimeBusy(false)
    }
  }

  const stopRuntime = async (): Promise<void> => {
    setRuntimeBusy(true)
    setRuntimeError(null)
    try {
      await window.api.comfyRuntimeStop()
      await refreshComfyRuntime()
      await refreshComfy()
    } catch (err) {
      setRuntimeError(`停止失败：${String((err as Error).message ?? err)}`)
    } finally {
      setRuntimeBusy(false)
    }
  }

  const downloadUpdate = (): void => {
    setDownloading(true)
    void window.api
      .updateDownload()
      .then((info) => {
        useApp.setState({ update: info })
      })
      .finally(() => setDownloading(false))
  }

  const checkUpdate = (): void => {
    setChecking(true)
    void window.api.updateCheck().then((info) => {
      useApp.setState({ update: info })
      setChecking(false)
    })
  }

  const importTemplateFile = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setTplBusy(true)
    try {
      if (!project) throw new Error('请先打开一个项目')
      if (file.size > 20 * 1024 * 1024) throw new Error('文件过大（最多 20MB）')
      let parsed: unknown
      try {
        parsed = JSON.parse(await file.text())
      } catch {
        throw new Error('文件不是有效的 JSON')
      }
      const name = file.name.replace(/\.json$/i, '').trim() || '导入的工作流'
      const tpl = await window.api.projectImportTemplate({ name, apiJson: parsed })
      const latest = await window.api.projectGetCurrent()
      if (latest) useApp.setState({ project: latest })
      pushNotice('ok', `已导入工作流模板「${tpl.name}」`)
    } catch (err) {
      pushNotice('danger', `导入工作流失败：${String((err as Error)?.message ?? err)}`)
    } finally {
      setTplBusy(false)
    }
  }

  const renameTemplate = async (id: string, raw: string): Promise<void> => {
    setRenamingTplId(null)
    const next = raw.trim()
    if (!next) return
    const cur = project?.templates.find((t) => t.id === id)
    if (!cur || cur.name === next) return
    setTplBusy(true)
    try {
      await persistProject((draft) => {
        if (draft.templates.some((t) => t.id !== id && t.name === next)) throw new Error('已有同名工作流模板')
        const t = draft.templates.find((x) => x.id === id)
        if (t) t.name = next
      })
      pushNotice('ok', `模板已改名为「${next}」`)
    } catch (err) {
      pushNotice('danger', `改名失败：${String((err as Error)?.message ?? err)}`)
    } finally {
      setTplBusy(false)
    }
  }

  const deleteTemplate = async (): Promise<void> => {
    const tpl = pendingDeleteTpl
    setPendingDeleteTpl(null)
    if (!tpl) return
    setTplBusy(true)
    try {
      await persistProject((draft) => {
        draft.templates = draft.templates.filter((t) => t.id !== tpl.id)
      })
      pushNotice('ok', `已删除工作流模板「${tpl.name}」`)
    } catch (err) {
      pushNotice('danger', `删除模板失败：${String((err as Error)?.message ?? err)}`)
    } finally {
      setTplBusy(false)
    }
  }

  const openDataFolder = async (): Promise<void> => {
    if (!dataDir) return
    try {
      const err = await window.api.openPath(dataDir)
      if (err) throw new Error(String(err))
    } catch (err) {
      pushNotice('danger', `打开数据目录失败：${String((err as Error)?.message ?? err)}`)
    }
  }

  const cleanupOrphans = async (): Promise<void> => {
    setPendingOrphan(false)
    setMaintenanceBusy(true)
    try {
      const r = await window.api.mediaCleanupOrphans()
      if (r.error) throw new Error(r.error)
      pushNotice('ok', r.removed > 0 ? `已清理 ${r.removed} 个孤儿媒体文件` : '没有发现可清理的孤儿媒体文件')
    } catch (err) {
      pushNotice('danger', `清理孤儿媒体失败：${String((err as Error)?.message ?? err)}`)
    } finally {
      setMaintenanceBusy(false)
    }
  }

  /** 设置内容分类 */
  const ComfyConn = (
    <div className="panel p-5">
      <div className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
        <ShieldCheck size={15} className="text-accent-400" />
        ComfyUI 连接
      </div>

      <div className="space-y-3">
        <div className="grid grid-cols-[1fr_110px_auto] gap-2">
          <div>
            <label className="label">地址</label>
            <input className="field" value={host} onChange={(e) => setHost(e.target.value)} placeholder="127.0.0.1" />
          </div>
          <div>
            <label className="label">端口</label>
            <input className="field" value={port} onChange={(e) => setPort(e.target.value)} placeholder="8188" />
          </div>
          <div>
            <label className="label">协议</label>
            <select
              className="field"
              value={protocol}
              onChange={(e) => setProtocol(e.target.value as 'http' | 'https')}
            >
              <option value="http">http</option>
              <option value="https">https</option>
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-500">状态</span>
          <span className={comfy?.online ? 'text-emerald-400' : 'text-rose-400'}>
            {comfy?.online ? `已连接 · v${comfy.version}` : '未连接'}
          </span>
        </div>

        <div className="flex gap-2">
          <button className="btn-ghost" onClick={() => void refreshComfy()}>
            <RefreshCw size={15} />
            刷新
          </button>
          <button className="btn-primary" onClick={runTest}>
            <RotateCw size={15} />
            测试连接
          </button>
          <button className="btn-ghost" disabled={!project} onClick={() => void saveComfy()}>
            <Save size={15} />
            {savedFlag ? '已保存' : '保存'}
          </button>
        </div>

        {!project && <div className="text-xs text-slate-500">需要打开项目后才能保存连接配置</div>}
        {testResult && (
          <div
            className={`rounded-lg px-3 py-2.5 text-sm ${
              testResult.ok ? 'bg-emerald-500/10 text-emerald-300' : 'bg-rose-500/10 text-rose-300'
            }`}
          >
            {testResult.ok ? `连接成功，ComfyUI v${testResult.version}` : testResult.error}
          </div>
        )}

        {/* 本机 ComfyUI 运行时：路径 + 启动/停止（与上面的连接配置相互独立） */}
        <div className="border-t border-white/10 pt-3">
          <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-300">
            本机 ComfyUI
            {(() => {
              const s = comfyRuntime?.status ?? 'missing'
              const map: Record<string, { label: string; tone: string }> = {
                missing: { label: '未安装', tone: 'text-slate-400' },
                installed: { label: '已安装（未运行）', tone: 'text-amber-400' },
                starting: { label: '启动中…', tone: 'text-accent-400' },
                running: { label: '运行中', tone: 'text-emerald-400' },
                stopped: { label: '已停止', tone: 'text-slate-400' },
                error: { label: '出错', tone: 'text-rose-400' }
              }
              const m = map[s] ?? map.missing
              return <span className={`rounded bg-white/5 px-2 py-0.5 text-[11px] ${m.tone}`}>{m.label}</span>
            })()}
            {comfyRuntime?.status === 'running' && (
              <span className="text-[11px] text-slate-500">
                pid {comfyRuntime.pid} · 端口 {comfyRuntime.port}
              </span>
            )}
          </div>
          <div className="grid grid-cols-[1fr_110px_auto] gap-2">
            <div>
              <label className="label">ComfyUI 路径（含 main.py 或 ComfyUI\ 子目录）</label>
              <input
                className="field"
                placeholder="例如 E:\ComfyUI"
                value={runtimeRoot}
                onChange={(e) => setRuntimeRoot(e.target.value)}
              />
            </div>
            <div>
              <label className="label">端口</label>
              <input className="field" value={runtimePort} onChange={(e) => setRuntimePort(e.target.value)} />
            </div>
            <div className="flex items-end gap-2">
              <button className="btn-ghost" onClick={() => void saveRuntimeConfig()} title="保存路径与端口">
                <Save size={15} />
              </button>
            </div>
          </div>
          <div className="mt-2 flex gap-2">
            {comfyRuntime?.status === 'running' ? (
              <button className="btn-ghost" disabled={runtimeBusy} onClick={() => void stopRuntime()}>
                <Square size={15} /> 停止
              </button>
            ) : (
              <button
                className="btn-primary"
                disabled={runtimeBusy || !runtimeRoot.trim()}
                title={runtimeRoot.trim() ? undefined : '请先填写并保存 ComfyUI 路径'}
                onClick={() => void startRuntime()}
              >
                <Play size={15} /> 启动
              </button>
            )}
            <button className="btn-ghost" disabled={runtimeBusy} onClick={() => void refreshComfyRuntime()}>
              <RefreshCw size={15} /> 刷新状态
            </button>
          </div>
          {runtimeError && <div className="mt-2 text-xs text-rose-400">{runtimeError}</div>}
          {comfyRuntime?.status === 'missing' && (
            <div className="mt-2 text-xs text-amber-300">
              还没找到 ComfyUI：可填上面的路径并保存，或让软件自动检测（启动时会检测一次）。
            </div>
          )}
          {comfyRuntime?.logTail && (
            <pre className="mt-2 max-h-32 overflow-auto rounded-lg bg-ink-950/70 p-2 font-mono text-[11px] leading-relaxed text-slate-400">
              {comfyRuntime.logTail}
            </pre>
          )}
        </div>
      </div>
    </div>
  )

  const McpPanel = (
    <div className="panel p-5">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-medium text-white">
          <Plug size={15} className="text-accent-400" />
          MCP 接入（AI 助手调用）
        </div>
        {mcp && (
          <button
            className="btn-ghost"
            onClick={() => {
              const cfg = {
                mcpServers: {
                  'jingxu-studio': {
                    command: mcp.command,
                    args: mcp.args,
                    env: { JXGF_PROJECTS: mcp.projectsDir }
                  }
                }
              }
              void navigator.clipboard.writeText(JSON.stringify(cfg, null, 2)).then(() => {
                setCopied(true)
                setTimeout(() => setCopied(false), 2000)
              })
            }}
          >
            <Copy size={14} />
            {copied ? '已复制' : '复制配置 JSON'}
          </button>
        )}
      </div>

      <div className="mb-3 text-xs text-slate-500">
        让豆包 / DeepSeek Harness / Claude 等 AI 助手直接读写剧本分镜与资产管理。把下面的配置粘贴到 AI 客户端的「MCP
        服务器」设置里（stdio 类型）。
      </div>

      {!mcp ? (
        <div className="text-sm text-slate-500">读取中…</div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            ✅ {mcp.note}——换电脑安装本软件后，此处配置自动适配，无需手动改路径。
          </div>
          <div className="grid grid-cols-1 gap-2 text-sm">
            <div className="flex items-center gap-2">
              <span className="w-24 shrink-0 text-xs text-slate-500">启动命令</span>
              <code className="min-w-0 flex-1 truncate rounded bg-ink-950/60 px-2 py-1 text-xs text-slate-300">
                {mcp.command}
              </code>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-24 shrink-0 text-xs text-slate-500">服务器脚本</span>
              <code className="min-w-0 flex-1 truncate rounded bg-ink-950/60 px-2 py-1 text-xs text-slate-300">
                {mcp.script}
              </code>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-24 shrink-0 text-xs text-slate-500">项目目录</span>
              <code className="min-w-0 flex-1 truncate rounded bg-ink-950/60 px-2 py-1 text-xs text-slate-300">
                {mcp.projectsDir}
              </code>
            </div>
          </div>

          <pre className="max-h-56 overflow-auto rounded-lg bg-ink-950/70 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
            {JSON.stringify(
              {
                mcpServers: {
                  'jingxu-studio': {
                    command: mcp.command,
                    args: mcp.args,
                    env: mcp.env
                  }
                }
              },
              null,
              2
            )}
          </pre>

          {/* 【豆包连接器】HTTP (Streamable HTTP) 模式 */}
          <div className="mt-4 rounded-lg border border-accent-500/30 bg-accent-500/5 p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-xs font-medium text-accent-300">豆包「自定义连接器」接入（HTTP）</div>
              <button
                className="btn-ghost"
                onClick={() => {
                  const text = mcp.httpUrl || 'http://127.0.0.1:17890/mcp'
                  void navigator.clipboard.writeText(text).then(() => {
                    setCopiedHttp(true)
                    setTimeout(() => setCopiedHttp(false), 2000)
                  })
                }}
              >
                <Copy size={13} />
                {copiedHttp ? '已复制' : '复制 URL'}
              </button>
            </div>
            <div className="space-y-1.5 text-[11px] text-slate-400">
              <div className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-slate-500">传输类型</span>
                <span className="text-slate-200">HTTP（Streamable HTTP）</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-slate-500">服务器 URL</span>
                <code className="min-w-0 flex-1 truncate rounded bg-ink-950/60 px-2 py-1 text-accent-300">
                  {mcp.httpUrl || 'http://127.0.0.1:17890/mcp'}
                </code>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-slate-500">自定义 Header</span>
                <span className="text-slate-200">无需填写</span>
              </div>
            </div>
            <div className="mt-2 text-[11px] leading-relaxed text-amber-300/90">
              需先启动 HTTP 服务：双击项目根目录的「启动MCP-HTTP.bat」，或在命令行运行
              <code className="mx-1 rounded bg-ink-950/60 px-1 py-0.5 text-[10px]">
                JXGF_MCP_HTTP=1 node out/mcp/server.mjs
              </code>
              （打包版用软件自带运行时，bat 已配好）。启动后在豆包「插件·技能·伙伴 → 新建自定义连接器」填上面的 URL
              即可。
            </div>
          </div>

          <div className="text-[11px] text-slate-600">
            提供的工具：list_projects / create_asset / update_asset / create_script / create_episode / create_scene /
            create_shot / add_shots（批量）/ list_shots / get_shot / update_shot（含 prompt 提示词）/
            update_segment（分段参数）/ 记忆库 / H3 技能 / 剧本剧集分镜删除 等共 26 个。 详见 docs/MCP接入指南.md。
          </div>
        </div>
      )}
    </div>
  )

  const templates = project?.templates ?? []
  const TemplatesPanel = (
    <div className="panel p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-medium text-white">
          <FileJson size={15} className="text-accent-400" />
          工作流模板管理
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={tplFileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => void importTemplateFile(e)}
          />
          <button
            className="btn-primary !px-3 !py-1.5 text-xs"
            disabled={!project || tplBusy}
            onClick={() => tplFileRef.current?.click()}
            title={project ? '选择 ComfyUI 导出的 API 或 UI 工作流 JSON' : '请先打开一个项目'}
          >
            <Upload size={13} />
            {tplBusy ? '处理中…' : '导入工作流 JSON'}
          </button>
        </div>
      </div>
      <div className="mb-3 text-xs leading-relaxed text-slate-500">
        支持 ComfyUI 原生导出的工作流 JSON 与 {'{ nodes, links }'} UI 格式（需要 ComfyUI
        在线转换）。内置模板会在打开工程时自动补齐；删除内置模板后，下次打开工程还会自动补回。
      </div>
      {!project ? (
        <div className="text-sm text-slate-500">打开一个项目后可查看和管理它的工作流模板。</div>
      ) : templates.length === 0 ? (
        <div className="rounded-lg border border-dashed border-white/10 px-3 py-4 text-sm text-slate-500">
          当前工程还没有工作流模板，点右上角「导入工作流 JSON」添加。
        </div>
      ) : (
        <div className="max-h-[320px] space-y-2 overflow-y-auto pr-1">
          {templates.map((t) => (
            <div
              key={t.id}
              className="flex items-center gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2"
            >
              <FileJson size={14} className="shrink-0 text-slate-500" aria-hidden="true" />
              {renamingTplId === t.id ? (
                <input
                  className="field min-w-0 flex-1 !py-1"
                  defaultValue={t.name}
                  autoFocus
                  aria-label="工作流模板名称"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      e.currentTarget.blur()
                    }
                    if (e.key === 'Escape') {
                      tplRenameCancelled.current = true
                      setRenamingTplId(null)
                    }
                  }}
                  onBlur={(e) => {
                    if (tplRenameCancelled.current) {
                      tplRenameCancelled.current = false
                      return
                    }
                    void renameTemplate(t.id, e.currentTarget.value)
                  }}
                />
              ) : (
                <span className="min-w-0 flex-1 truncate text-sm text-slate-200" title={t.name}>
                  {t.name}
                </span>
              )}
              <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-slate-400">
                {t.kind === 'video' ? '视频' : '图片'}
              </span>
              <button
                className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-accent-300"
                disabled={tplBusy}
                onClick={() => {
                  tplRenameCancelled.current = false
                  setRenamingTplId(t.id)
                }}
                title="重命名模板"
                aria-label={`重命名模板 ${t.name}`}
              >
                <Pencil size={12} />
              </button>
              <button
                className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-red-400"
                disabled={tplBusy}
                onClick={() => setPendingDeleteTpl(t)}
                title="删除模板"
                aria-label={`删除模板 ${t.name}`}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 text-[11px] text-slate-600">当前工程共 {templates.length} 个模板。</div>
    </div>
  )

  const MaintenancePanel = (
    <div className="panel p-5">
      <div className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
        <FolderOpen size={15} className="text-accent-400" />
        数据与维护
      </div>
      <div className="mb-3 rounded-lg bg-ink-950/60 px-3 py-2 text-xs text-slate-400">
        数据目录：<span className="break-all text-slate-300">{dataDir || '读取中…'}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-ghost !px-3 !py-1.5 text-xs" disabled={!dataDir} onClick={() => void openDataFolder()}>
          <FolderOpen size={13} />
          打开数据目录
        </button>
        <button
          className="btn-ghost !px-3 !py-1.5 text-xs text-rose-300 hover:bg-rose-500/10"
          disabled={!project || maintenanceBusy}
          onClick={() => setPendingOrphan(true)}
          title={project ? '清理当前工程 media/ 中没有任何引用的旧媒体文件' : '请先打开一个项目'}
        >
          <Trash2 size={13} />
          {maintenanceBusy ? '清理中…' : '清理孤儿媒体'}
        </button>
        <button
          className="btn-ghost !px-3 !py-1.5 text-xs"
          onClick={() => {
            try {
              window.localStorage.removeItem('jxgf:onboarding:v1')
            } catch {
              // ignore
            }
            pushNotice('ok', '已重置新手引导，回到仪表盘即可看到')
          }}
        >
          <RefreshCw size={13} />
          重新显示新手引导
        </button>
      </div>
      <div className="mt-2 text-[11px] leading-relaxed text-slate-600">
        孤儿媒体：当前工程 media/ 目录内没有被资产、分镜产物或回收站快照引用、且写入超过 10
        分钟的文件。清理不影响其它工程。
      </div>
    </div>
  )

  // 网络与下载源设置（对齐绘世启动器的网络设置面板）
  const AboutPanel = (
    <div className="panel p-5">
      <div className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
        <Download size={15} className="text-accent-400" />
        关于与更新
      </div>
      <div className="mb-4 space-y-2 text-sm text-slate-300">
        <div className="flex justify-between">
          <span className="text-slate-500">当前版本</span>
          <span className="text-slate-200">{update?.currentVersion ?? '—'}</span>
        </div>
        {update?.available && (
          <div className="flex justify-between">
            <span className="text-slate-500">发现新版本</span>
            <span className="text-accent-400">{update.version}</span>
          </div>
        )}
        {typeof update?.percent === 'number' && update.percent > 0 && !update.downloaded && (
          <div>
            <div className="mb-1 flex justify-between text-xs text-slate-400">
              <span>正在下载更新…</span>
              <span>{update.percent}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="h-full bg-accent-500 transition-all" style={{ width: `${update.percent}%` }} />
            </div>
          </div>
        )}
        {update?.downloaded && (
          <div className="rounded bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            更新已下载完成（{update.version}），点下方按钮重启安装
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-ghost" disabled={checking} onClick={checkUpdate}>
          <RefreshCw size={15} className={checking ? 'animate-spin' : ''} />
          {checking ? '检查中…' : '检查更新'}
        </button>
        {update?.available && !update.downloaded && (
          <button className="btn-primary" disabled={downloading} onClick={downloadUpdate}>
            <Download size={15} className={downloading ? 'animate-pulse' : ''} />
            {downloading ? '下载中…' : '下载更新'}
          </button>
        )}
        {update?.downloaded && (
          <button className="btn-primary" onClick={() => void window.api.updateInstall()}>
            重启并安装
          </button>
        )}
      </div>
      {update?.error && <div className="mt-3 text-xs text-rose-400">更新出错：{update.error}</div>}
      {!update?.error && !update?.available && update?.releaseNotes && (
        <div className="mt-3 text-xs text-slate-500">{update.releaseNotes}</div>
      )}
    </div>
  )

  return (
    <div>
      <PageHeader title="设置" desc="ComfyUI 连接、工作流模板、节点能力、MCP 接入、数据维护与更新" />

      <div className="px-8 pb-8 space-y-4">
        {/* 一、ComfyUI 连接 */}
        <section>
          <div className="mb-2 text-xs font-medium text-slate-500">一 · ComfyUI 连接</div>
          {ComfyConn}
        </section>

        {/* 二、工作流模板管理 */}
        <section>
          <div className="mb-2 text-xs font-medium text-slate-500">二 · 工作流模板</div>
          {TemplatesPanel}
        </section>

        {/* 三、节点能力总览 */}
        <section>
          <div className="mb-2 text-xs font-medium text-slate-500">三 · 节点能力总览</div>
          <NodeCatalogPanel />
        </section>

        {/* 四、MCP 接入（AI 助手调用） */}
        <section>
          <div className="mb-2 text-xs font-medium text-slate-500">四 · MCP 接入</div>
          {McpPanel}
        </section>

        {/* 五、数据与维护 */}
        <section>
          <div className="mb-2 text-xs font-medium text-slate-500">五 · 数据与维护</div>
          {MaintenancePanel}
        </section>

        {/* 六、关于与更新 */}
        <section>
          <div className="mb-2 text-xs font-medium text-slate-500">六 · 关于与更新</div>
          {AboutPanel}
        </section>
      </div>

      {pendingDeleteTpl && (
        <ConfirmDialog
          title="删除工作流模板"
          danger
          confirmText="删除模板"
          message={`确定删除模板「${pendingDeleteTpl.name}」吗？\n不会删除已生成的分镜或资产图；删除内置模板后，下次打开工程会自动补回。`}
          onConfirm={() => void deleteTemplate()}
          onCancel={() => setPendingDeleteTpl(null)}
        />
      )}

      {pendingOrphan && (
        <ConfirmDialog
          title="清理孤儿媒体"
          danger
          confirmText="开始清理"
          message="将扫描当前工程 media/ 目录，删除没有被资产、分镜产物或回收站快照引用、且写入超过 10 分钟的媒体文件。无法恢复，确定继续吗？"
          onConfirm={() => void cleanupOrphans()}
          onCancel={() => setPendingOrphan(false)}
        />
      )}
    </div>
  )
}
