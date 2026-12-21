import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import type { Project, ProjectSummary, ProjectTrashItem } from '@shared/types'

/** 容错 UTF-8 BOM 的 JSON 解析（用户可能用记事本编辑过 project.json） */
function parseJsonLoose(raw: string): unknown {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
  return JSON.parse(text)
}

export const uid = (prefix = ''): string => prefix + crypto.randomBytes(6).toString('hex')
export const now = (): string => new Date().toISOString()

const PROJECT_FILE = 'project.json'
const SCHEMA = 1

export function emptyProject(name = '未命名项目'): Project {
  const script = { id: uid('scr_'), index: 1, name: '剧本一', createdAt: now() }
  return {
    schema: SCHEMA,
    id: uid('prj_'),
    name,
    createdAt: now(),
    updatedAt: now(),
    settings: {
      comfy: { host: '127.0.0.1', port: 8188, protocol: 'http' },
      aspect: '16:9',
      style: '',
      autoRetry: 1,
      retryDelaySec: 8,
      activeScriptId: script.id,
      activeEpisodeId: null,
      presetId: 'auto'
    },
    scripts: [script],
    episodes: [],
    scenes: [],
    shots: [],
    assets: [],
    templates: [],
    aiChat: [],
    trash: []
  }
}

function migrate(data: Project): Project {
  const base = emptyProject(data?.name || '未命名项目')
  const merged: Project = { ...base, ...data, schema: SCHEMA }
  for (const key of ['scripts', 'episodes', 'scenes', 'shots', 'assets', 'templates', 'aiChat', 'trash'] as const) {
    if (!Array.isArray(merged[key])) merged[key] = []
  }
  merged.settings = { ...base.settings, ...(data?.settings || {}) }
  merged.settings.comfy = { ...base.settings.comfy, ...(data?.settings?.comfy || {}) }
  return merged
}

/**
 * 把后台写回的产物合并进"基于旧快照的待保存项目"：只补 incoming 里缺失的产物（按 file 去重），
 * 不删除用户改动的字段。仅在乐观锁检测到快照过期时调用。
 */
function mergeBackgroundOutputs(incoming: Project, current: Project): void {
  for (const curShot of current.shots ?? []) {
    const target = (incoming.shots ?? []).find((s) => s.id === curShot.id)
    if (!target) continue
    const have = new Set((target.outputs ?? []).map((o) => o.file))
    for (const o of curShot.outputs ?? []) {
      if (!have.has(o.file)) (target.outputs ??= []).push({ ...o })
    }
  }
  for (const curAsset of current.assets ?? []) {
    const target = (incoming.assets ?? []).find((a) => a.id === curAsset.id)
    if (!target) continue
    const have = new Set(target.images ?? [])
    for (const f of curAsset.images ?? []) if (!have.has(f)) (target.images ??= []).push(f)
    if (!target.coverFile && curAsset.coverFile) target.coverFile = curAsset.coverFile
  }
}

/**
 * 项目仓库：一个项目一个目录，project.json + media/ 子目录。
 * 不引入数据库，文件即真相，方便备份与迁移。
 */
export class ProjectStore {
  private current: Project | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly projectsDir: string
  /** 工程回收站目录：被删工程整目录移到这里，可恢复或永久删除 */
  private readonly trashDir: string
  /** 串行化 flush：多个调用方（jobs 回写 / 防抖保存 / 窗口关闭）可能并发，排队依次写盘 */
  private flushChain: Promise<void> = Promise.resolve()
  /** 运行时乐观锁计数：任何对 current 的写入都递增，供渲染层保存时判断是否基于过期快照 */
  private rev = 0

  constructor(projectsDir: string) {
    this.projectsDir = projectsDir
    this.trashDir = path.join(projectsDir, '.trash')
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.projectsDir, { recursive: true })
  }

  private projectRoot(id: string): string {
    return path.join(this.projectsDir, id)
  }

  /**
   * 校验工程 id 并返回它的根目录（绝对路径）。
   *
   * 安全约束（删除 / 复制 / 改名都走这里）：id 只允许是 projectsDir 下的**直接子目录名**。
   * 拒绝：空串、`.`/`..`、含 `/` `\` `\0` 的值、绝对路径、盘符前缀、超长，
   * 并用 resolve 后再比对父目录的方式兜底——任何形式的路径穿越都拿不到 projectsDir 之外的目录。
   */
  private safeRoot(id: string): string {
    const name = typeof id === 'string' ? id.trim() : ''
    if (!name || name.length > 128) throw new Error('工程 id 无效')
    if (name === '.' || name === '..') throw new Error('工程 id 无效')
    if (/[\\/]/.test(name) || name.includes('\0')) throw new Error('工程 id 无效')
    if (path.isAbsolute(name) || /^[a-zA-Z]:/.test(name)) throw new Error('工程 id 无效')
    if (path.basename(name) !== name) throw new Error('工程 id 无效')
    const base = path.resolve(this.projectsDir)
    const root = path.resolve(base, name)
    // resolve 之后父目录必须仍是 projectsDir 本身，否则说明 id 试图跳出目录
    if (path.dirname(root) !== base) throw new Error('工程 id 无效')
    return root
  }

  /** 在磁盘上原子地写一份 project.json（tmp + rename 重试 + 兜底覆盖写），并串行到 flushChain */
  private async writeProjectFile(id: string, project: Project): Promise<void> {
    const file = path.join(this.projectRoot(id), PROJECT_FILE)
    const body = JSON.stringify(project, null, 2)
    this.flushChain = this.flushChain.then(async () => {
      await fsp.mkdir(path.join(this.projectRoot(id), 'media'), { recursive: true })
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
      await fsp.writeFile(tmp, body, 'utf8')
      if (fs.existsSync(file)) await fsp.copyFile(file, `${file}.bak`).catch(() => undefined)
      let renamed = false
      for (let i = 0; i < 6; i++) {
        try {
          await fsp.rename(tmp, file)
          renamed = true
          break
        } catch {
          await new Promise((r) => setTimeout(r, 120))
        }
      }
      if (!renamed) {
        await fsp.writeFile(file, body, 'utf8')
        await fsp.rm(tmp, { force: true })
      }
    })
    await this.flushChain
  }

  async list(): Promise<ProjectSummary[]> {
    await this.init()
    const out: ProjectSummary[] = []
    for (const entry of await fsp.readdir(this.projectsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === '.trash') continue
      const file = path.join(this.projectsDir, entry.name, PROJECT_FILE)
      try {
        const raw = await fsp.readFile(file, 'utf8')
        const p = parseJsonLoose(raw) as Project
        out.push({
          id: p.id,
          name: p.name,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          assetCount: p.assets?.length ?? 0,
          shotCount: p.shots?.length ?? 0,
          scriptCount: p.scripts?.length ?? 0
        })
      } catch {
        // 损坏的项目目录跳过
      }
    }
    return out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  }

  async create(name: string): Promise<Project> {
    await this.init()
    const p = emptyProject(name)
    this.current = p
    this.rev += 1
    p.rev = this.rev
    await this.flush()
    return p
  }

  async open(id: string): Promise<Project> {
    // 先把队列里待写的工程落盘再读——否则会读到旧数据，把 current（连同后台刚写回的产物）拉回过去
    await this.flush()
    const file = path.join(this.projectsDir, id, PROJECT_FILE)
    const raw = await fsp.readFile(file, 'utf8')
    this.current = migrate(parseJsonLoose(raw) as Project)
    // 新读入的快照给一个新的乐观锁版本：渲染层之后保存时才有新旧依据
    this.rev += 1
    this.current.rev = this.rev
    return this.current
  }

  getCurrent(): Project | null {
    return this.current
  }

  /** 给 IPC 用的快照：带上乐观锁 rev，渲染层保存时原样回传以校验是否过期 */
  snapshot(): Project | null {
    if (!this.current) return null
    return { ...structuredClone(this.current), rev: this.rev }
  }

  /**
   * 渲染进程把整份项目数据回传保存（落盘后再返回，避免随后重读磁盘拿到旧数据）。
   * 乐观锁：若 project.rev 缺失或落后于当前 rev，说明渲染层拿着的是旧快照
   * （openProject 返回的旧对象 / 页面滞留的 state），期间可能已有后台写入
   * （生成产物回写）——此时把 current 里的产物合并回来再保存，避免旧快照把
   * 刚生成的产物抹掉（表现为「生成完成但资产里不显示」）。
   * rev 一致则直接保存（用户主动删除版本的意图能正常生效）。
   */
  async save(project: Project): Promise<Project> {
    if (this.current && project.rev !== this.rev) {
      mergeBackgroundOutputs(project, this.current)
    }
    const nextRev = this.rev + 1
    project.updatedAt = now()
    const saved = migrate(project)
    saved.rev = nextRev
    this.current = saved
    this.rev = nextRev
    await this.flush()
    return this.current
  }

  private scheduleFlush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.flush().catch((err) => console.error('[store] flush failed', err))
    }, 250)
  }

  async flush(): Promise<void> {
    // 串行排队：避免并发 flush 写同一个 tmp 文件导致覆盖/丢数据
    this.flushChain = this.flushChain.then(() => this.doFlush())
    return this.flushChain
  }

  private async doFlush(): Promise<void> {
    if (!this.current) return
    const root = this.projectRoot(this.current.id)
    await fsp.mkdir(root, { recursive: true })
    await fsp.mkdir(path.join(root, 'media'), { recursive: true })
    const file = path.join(root, PROJECT_FILE)
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    const body = JSON.stringify(this.current, null, 2)
    await fsp.writeFile(tmp, body, 'utf8')
    if (fs.existsSync(file)) {
      await fsp.copyFile(file, `${file}.bak`).catch(() => undefined)
    }
    // Windows 上 project.json 可能被杀毒/索引/另一实例瞬时占用，rename 会抛 EPERM。
    // 这里重试；仍失败则回退为直接覆盖写，保证工程一定能落盘（否则删除等写操作会静默丢失）。
    let renamed = false
    for (let i = 0; i < 6; i++) {
      try {
        await fsp.rename(tmp, file)
        renamed = true
        break
      } catch {
        await new Promise((r) => setTimeout(r, 120))
      }
    }
    if (!renamed) {
      try {
        await fsp.writeFile(file, body, 'utf8')
        await fsp.rm(tmp, { force: true })
      } catch (err) {
        // 兜底也失败时留下 tmp（不误删），并明确抛出，让前端能提示用户
        throw new Error(`工程保存失败：${String((err as Error).message ?? err)}`)
      }
    }
  }

  mediaDir(): string {
    if (!this.current) throw new Error('没有打开的项目')
    return this.mediaDirFor(this.current.id)
  }

  /** 指定工程的 media 目录（不依赖 current，供后台任务归档到提交时的工程） */
  mediaDirFor(id: string): string {
    return path.join(this.projectRoot(id), 'media')
  }

  /**
   * 后台任务回写：把产物写进"提交任务时的工程"，即使此时用户已切到别的工程。
   * - 目标就是 current：直接改内存 current（前端 done 快照能拿到），再落盘。
   * - 目标不是 current：从磁盘读出来改完写回，绝不动 current，避免把用户正在看的工程切走。
   * 两条路径都复用 flushChain 串行化，避免与防抖保存/窗口关闭写盘互相覆盖。
   */
  async mutateProject(id: string, fn: (p: Project) => void): Promise<boolean> {
    if (this.current?.id === id) {
      fn(this.current)
      this.rev += 1
      await this.flush()
      return true
    }
    // 非当前工程：读盘 → 改 → 写盘（串行），不影响 current
    const file = path.join(this.projectRoot(id), PROJECT_FILE)
    let project: Project
    try {
      const raw = await fsp.readFile(file, 'utf8')
      project = migrate(parseJsonLoose(raw) as Project)
    } catch {
      return false
    }
    fn(project)
    project.updatedAt = now()
    await this.writeProjectFile(id, project)
    return true
  }

  /**
   * 删除前的二次校验：目录必须真实存在、是普通目录（不是符号链接），
   * 且 realpath 之后仍然位于 projectsDir 之下——防止有人把工程目录换成指向别处的软链。
   */
  private async assertRealProjectDir(id: string): Promise<string> {
    const root = this.safeRoot(id)
    let st: Awaited<ReturnType<typeof fsp.lstat>>
    try {
      st = await fsp.lstat(root)
    } catch {
      throw new Error('工程不存在')
    }
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('工程目录无效，拒绝操作')
    const baseReal = await fsp.realpath(path.resolve(this.projectsDir))
    const real = await fsp.realpath(root)
    const norm = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p)
    if (norm(path.dirname(real)) !== norm(baseReal)) throw new Error('工程目录无效，拒绝操作')
    return root
  }

  /**
   * 重命名工程：只改 project.json 的 name + updatedAt。
   * - 目标是当前打开的工程：改内存 current（前端随后拿到的是最新快照）并走现有原子落盘。
   * - 否则：读盘 → 改 → 原子写回，完全不影响 current。
   */
  async rename(id: string, name: string): Promise<Project> {
    const next = typeof name === 'string' ? name.trim() : ''
    if (!next) throw new Error('工程名称不能为空')
    if (next.length > 120) throw new Error('工程名称过长（最多 120 个字符）')
    const root = this.safeRoot(id)
    if (this.current?.id === id) {
      this.current.name = next
      this.current.updatedAt = now()
      this.rev += 1
      this.current.rev = this.rev
      await this.flush()
      return this.current
    }
    let project: Project
    try {
      // 只做最小改动：不跑 migrate，避免顺手改写用户没碰过的字段
      project = parseJsonLoose(await fsp.readFile(path.join(root, PROJECT_FILE), 'utf8')) as Project
    } catch {
      throw new Error('工程不存在或已损坏')
    }
    project.name = next
    project.updatedAt = now()
    await this.writeProjectFile(id, project)
    return project
  }

  /**
   * 删除工程 = 整目录移入回收站（projects/.trash/<trashId>/），可恢复或永久删除。
   *
   * 安全要点：
   * 1. id 经 safeRoot 白名单校验 + assertRealProjectDir 的 realpath 校验，只能命中 projectsDir 的直接子目录；
   * 2. 删的是 current 时先落盘最新状态再置空——回收站里保留的是用户最后看到的那一版；
   * 3. 等已排队的写盘任务跑完再移动目录，避免移动瞬间有写入线程重建目录。
   */
  async remove(id: string): Promise<boolean> {
    const root = await this.assertRealProjectDir(id)
    let name = id
    try {
      const p = parseJsonLoose(await fsp.readFile(path.join(root, PROJECT_FILE), 'utf8')) as Project
      name = p.name || id
    } catch {
      // 读不到名称不影响移入回收站
    }
    if (this.current?.id === id) {
      if (this.timer) {
        clearTimeout(this.timer)
        this.timer = null
      }
      await this.flush().catch(() => undefined)
    }
    await this.flushChain.catch(() => undefined)
    if (this.current?.id === id) {
      this.current = null
      this.rev += 1
    }
    await fsp.mkdir(this.trashDir, { recursive: true })
    const trashId = uid('tr_')
    const dest = path.join(this.trashDir, trashId)
    let moved = false
    let lastErr: unknown = null
    for (let i = 0; i < 5; i++) {
      try {
        await fsp.rename(root, dest)
        moved = true
        break
      } catch (err) {
        lastErr = err
        await new Promise((r) => setTimeout(r, 150))
      }
    }
    if (!moved) {
      try {
        await fsp.cp(root, dest, { recursive: true, errorOnExist: true, force: false })
        await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
      } catch (err) {
        const e = (lastErr ?? err) as Error
        throw new Error(`工程移入回收站失败：${String(e?.message ?? e)}`)
      }
    }
    const meta: ProjectTrashItem = { trashId, originalId: id, name, deletedAt: now() }
    await fsp
      .writeFile(path.join(dest, '.trash-meta.json'), JSON.stringify(meta, null, 2), 'utf8')
      .catch(() => undefined)
    return true
  }

  private trashRoot(trashId: string): string {
    const name = typeof trashId === 'string' ? trashId.trim() : ''
    if (!/^tr_[a-f0-9]{8,32}$/.test(name)) throw new Error('回收站 id 无效')
    const base = path.resolve(this.trashDir)
    const root = path.resolve(base, name)
    if (path.dirname(root) !== base) throw new Error('回收站 id 无效')
    return root
  }

  private async assertRealTrashDir(trashId: string): Promise<string> {
    const root = this.trashRoot(trashId)
    let st: Awaited<ReturnType<typeof fsp.lstat>>
    try {
      st = await fsp.lstat(root)
    } catch {
      throw new Error('回收站条目不存在')
    }
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('回收站目录无效，拒绝操作')
    const baseReal = await fsp.realpath(path.resolve(this.trashDir))
    const real = await fsp.realpath(root)
    const norm = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p)
    if (norm(path.dirname(real)) !== norm(baseReal)) throw new Error('回收站目录无效，拒绝操作')
    return root
  }

  /** 列出回收站里的工程（按删除时间倒序） */
  async listTrash(): Promise<ProjectTrashItem[]> {
    await fsp.mkdir(this.trashDir, { recursive: true })
    const out: ProjectTrashItem[] = []
    const entries = await fsp.readdir(this.trashDir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^tr_[a-f0-9]{8,32}$/.test(entry.name)) continue
      const root = path.join(this.trashDir, entry.name)
      try {
        const raw = await fsp.readFile(path.join(root, '.trash-meta.json'), 'utf8')
        const meta = JSON.parse(raw) as ProjectTrashItem
        if (!meta?.originalId || !meta?.name) continue
        out.push({ ...meta, trashId: entry.name })
      } catch {
        // 兜底：meta 文件写失败/被删时，用 project.json 还原基本信息
        try {
          const p = parseJsonLoose(await fsp.readFile(path.join(root, PROJECT_FILE), 'utf8')) as Project
          const st = await fsp.stat(root)
          out.push({
            trashId: entry.name,
            originalId: p.id,
            name: p.name || p.id,
            deletedAt: st.mtime.toISOString()
          })
        } catch {
          // 损坏的回收站目录跳过
        }
      }
    }
    return out.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1))
  }

  /** 从回收站恢复工程到原 id 目录；原位置已被同 id 工程占用时拒绝恢复 */
  async restoreTrash(trashId: string): Promise<ProjectTrashItem> {
    const root = await this.assertRealTrashDir(trashId)
    let meta: ProjectTrashItem | null = null
    try {
      meta = JSON.parse(await fsp.readFile(path.join(root, '.trash-meta.json'), 'utf8')) as ProjectTrashItem
    } catch {
      // meta 缺失时用 project.json 兜底（保持初始 null）
    }
    if (!meta?.originalId) {
      try {
        const p = parseJsonLoose(await fsp.readFile(path.join(root, PROJECT_FILE), 'utf8')) as Project
        const st = await fsp.stat(root)
        meta = { trashId, originalId: p.id, name: p.name || p.id, deletedAt: st.mtime.toISOString() }
      } catch {
        throw new Error('回收站里的工程已损坏，无法恢复')
      }
    }
    const dest = this.safeRoot(meta.originalId)
    if (fs.existsSync(dest)) throw new Error('原工程位置已存在同 id 的工程，无法恢复')
    await fsp.mkdir(path.resolve(this.projectsDir), { recursive: true })
    let moved = false
    let lastErr: unknown = null
    for (let i = 0; i < 5; i++) {
      try {
        await fsp.rename(root, dest)
        moved = true
        break
      } catch (err) {
        lastErr = err
        await new Promise((r) => setTimeout(r, 150))
      }
    }
    if (!moved) {
      try {
        await fsp.cp(root, dest, { recursive: true, errorOnExist: true, force: false })
        await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
      } catch (err) {
        const e = (lastErr ?? err) as Error
        throw new Error(`恢复工程失败：${String(e?.message ?? e)}`)
      }
    }
    await fsp.rm(path.join(dest, '.trash-meta.json'), { force: true }).catch(() => undefined)
    return { ...meta, trashId }
  }

  /** 永久删除回收站里的一个工程 */
  async purgeTrash(trashId: string): Promise<boolean> {
    const root = await this.assertRealTrashDir(trashId)
    await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
    return true
  }

  /**
   * 删除后的补刀清理：目录可能被「删除瞬间仍在下载产物」的在跑任务重建出来，
   * 这里静默再删一次。目录已不存在不算错（返回 false）。安全校验与 remove 完全一致。
   */
  async purgeIfExists(id: string): Promise<boolean> {
    let root: string
    try {
      root = await this.assertRealProjectDir(id)
    } catch {
      return false
    }
    await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }).catch(() => undefined)
    return true
  }

  /**
   * 复制整个工程目录为一份新工程（新 id、刷新时间、名字加「副本」后缀）。
   * project.json 里的媒体是**绝对路径**，所以拷完目录后要把旧根路径整体替换成新根路径，
   * 否则副本会指回原工程的图片（改原工程就跟着变）。
   */
  async duplicate(id: string, newName?: string): Promise<Project> {
    const src = await this.assertRealProjectDir(id)
    // 源就是当前工程时先把内存里的最新状态落盘，复制到的是用户看到的版本
    if (this.current?.id === id) await this.flush()
    const newId = uid('prj_')
    const dest = this.safeRoot(newId)
    if (fs.existsSync(dest)) throw new Error('目标工程已存在')
    await fsp.cp(src, dest, { recursive: true, errorOnExist: true, force: false })

    const file = path.join(dest, PROJECT_FILE)
    let copy: Project
    try {
      copy = parseJsonLoose(await fsp.readFile(file, 'utf8')) as Project
    } catch {
      await fsp.rm(dest, { recursive: true, force: true }).catch(() => undefined)
      throw new Error('工程不存在或已损坏')
    }
    // 绝对路径改写：遍历整份数据，把所有以旧工程根目录开头的字符串换成新根目录。
    // 走对象遍历而不是 JSON 文本替换，避免 Windows 反斜杠转义 / 大小写差异导致漏改。
    const from = src.endsWith(path.sep) ? src.slice(0, -1) : src
    const to = dest.endsWith(path.sep) ? dest.slice(0, -1) : dest
    const norm = (s: string): string => (process.platform === 'win32' ? s.toLowerCase() : s)
    const rep = (s: string): string => (norm(s).startsWith(norm(from)) ? to + s.slice(from.length) : s)
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i += 1) {
          if (typeof v[i] === 'string') v[i] = rep(v[i] as string)
          else walk(v[i])
        }
        return
      }
      if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
          if (typeof x === 'string') (v as Record<string, unknown>)[k] = rep(x)
          else walk(x)
        }
      }
    }
    walk(copy)
    const ts = now()
    copy.id = newId
    copy.name = (newName?.trim() || `${(copy.name || '未命名项目').trim()} 副本`).slice(0, 120)
    copy.createdAt = ts
    copy.updatedAt = ts
    // 副本不带原工程的回收站，避免把旧删除记录一起复制一份
    copy.trash = []
    delete copy.rev
    // 副本不带原工程的备份/临时文件
    await fsp.rm(`${file}.bak`, { force: true }).catch(() => undefined)
    await this.writeProjectFile(newId, copy)
    return copy
  }

  /** 当前项目根目录（project.json 所在目录） */
  rootDir(): string {
    if (!this.current) throw new Error('没有打开的项目')
    return this.projectRoot(this.current.id)
  }

  /** 当前项目的记忆库目录（memory/） */
  memoryDir(): string {
    return path.join(this.rootDir(), 'memory')
  }
}
