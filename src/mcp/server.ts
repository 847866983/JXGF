#!/usr/bin/env node
/**
 * 镜序工坊 MCP 服务器（stdio + Streamable HTTP 双模式）。
 * 让 AI 助手（豆包 / DeepSeek Harness / Claude 等）直接操作本软件的
 * 剧本分镜与资产管理，工具见下方 TOOLS。
 *
 * 运行：
 *   - stdio（默认）：node src/mcp/server.mjs
 *   - HTTP（豆包连接器）：JXGF_MCP_HTTP=1 node src/mcp/server.mjs
 *     监听 127.0.0.1:<JXGF_MCP_PORT 或 17890>/mcp，豆包「新建自定义连接器」选 HTTP 填此 URL。
 * 项目目录：优先环境变量 JXGF_PROJECTS，否则自动探测 %APPDATA%\{镜序工坊,frameforge,FrameForge}\projects
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import http from 'node:http'
import { z } from 'zod'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  resolveProjectsDir,
  listProjects,
  openProject,
  saveProject,
  makeAsset,
  makeScript,
  makeEpisode,
  makeScene,
  makeShot,
  pickScriptId
} from './project-api.ts'
import { listMemory, readMemory, writeMemory, appendMemory } from '../main/core/memory.ts'
import { memoryFileOf } from '../shared/memory.ts'
import { readSkillMain, listSkillRefs, readSkillRef } from '../main/core/skill.ts'

const projectsDir = resolveProjectsDir()
const memoryDirOf = (projectId: string): string => path.join(projectsDir, projectId, 'memory')

// 解析内置技能目录（打包 resources/skills，开发 repo/skills）
function resolveSkillsRoot(): string {
  const cands: string[] = []
  if (process.env.JXGF_SKILLS) cands.push(process.env.JXGF_SKILLS)
  try {
    const here = path.dirname(fileURLToPath(import.meta.url))
    cands.push(path.join(here, '..', '..', 'skills')) // dev: src/mcp -> repo/skills
    cands.push(path.join(here, '..', 'skills')) // packaged: resources/mcp -> resources/skills
  } catch {
    // ignore
  }
  for (const c of cands) {
    try {
      if (fs.existsSync(path.join(c, 'forest-laoli-h3', 'SKILL.md'))) return c
    } catch {
      // next
    }
  }
  return cands[0] ?? ''
}
const skillsRoot = resolveSkillsRoot()

const server = new McpServer({ name: 'jingxu-studio', version: '0.1.0' })

// 帮助函数：加载项目 -> 修改 -> 保存
async function withProject<T>(
  projectId: string,
  fn: (p: ReturnType<typeof openProject> extends Promise<infer R> ? R : never) => Promise<T> | T
): Promise<T> {
  const project = await openProject(projectsDir, projectId)
  const result = await fn(project)
  await saveProject(projectsDir, project)
  return result
}

function ok(data: unknown): { content: { type: 'text'; text: string }[] } {
  return { content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] }
}

// ---------- 项目 ----------

server.tool('list_projects', '列出所有项目（id、名称、资产/分镜数量）', {}, async () => {
  const list = await listProjects(projectsDir)
  return ok({ projectsDir, projects: list })
})

server.tool(
  'get_project_summary',
  '读取某个项目的完整结构概览（剧本/剧集/场次/分镜/资产统计）',
  { projectId: z.string().describe('项目 id') },
  async ({ projectId }) => {
    const p = await openProject(projectsDir, projectId)
    return ok({
      id: p.id,
      name: p.name,
      scripts: p.scripts,
      episodes: p.episodes.length,
      scenes: p.scenes.length,
      shots: p.shots.length,
      assets: {
        characters: p.assets.filter((a) => a.kind === 'character').length,
        scenes: p.assets.filter((a) => a.kind === 'scene').length,
        props: p.assets.filter((a) => a.kind === 'prop').length
      }
    })
  }
)

// ---------- 资产 ----------

server.tool(
  'list_assets',
  '列出项目的资产库（可按类型 character/scene/prop 过滤）',
  { projectId: z.string(), kind: z.enum(['character', 'scene', 'prop']).optional() },
  async ({ projectId, kind }) => {
    const p = await openProject(projectsDir, projectId)
    const assets = kind ? p.assets.filter((a) => a.kind === kind) : p.assets
    return ok(assets)
  }
)

server.tool(
  'create_asset',
  '新建资产（角色/场景/道具）',
  {
    projectId: z.string(),
    kind: z.enum(['character', 'scene', 'prop']),
    name: z.string(),
    alias: z.string().optional(),
    tags: z.array(z.string()).optional(),
    description: z.string().optional().describe('中文描述'),
    prompt: z.string().optional().describe('英文绘图/生成提示词'),
    negative: z.string().optional()
  },
  async (args) => {
    const asset = await withProject(args.projectId, (p) => {
      const a = makeAsset({
        kind: args.kind,
        name: args.name,
        alias: args.alias,
        tags: args.tags,
        description: args.description,
        prompt: args.prompt,
        negative: args.negative
      })
      p.assets.push(a)
      return a
    })
    return ok({ created: asset })
  }
)

server.tool(
  'update_asset',
  '修改资产的字段（name/alias/tags/description/prompt/negative）',
  {
    projectId: z.string(),
    assetId: z.string(),
    patch: z
      .object({
        name: z.string().optional(),
        alias: z.string().optional(),
        tags: z.array(z.string()).optional(),
        description: z.string().optional(),
        prompt: z.string().optional(),
        negative: z.string().optional()
      })
      .describe('要修改的字段')
  },
  async ({ projectId, assetId, patch }) => {
    const asset = await withProject(projectId, (p) => {
      const a = p.assets.find((x) => x.id === assetId)
      if (!a) throw new Error(`找不到资产 ${assetId}`)
      Object.assign(a, patch, { updatedAt: new Date().toISOString() })
      return a
    })
    return ok({ updated: asset })
  }
)

server.tool(
  'delete_asset',
  '删除一个资产',
  { projectId: z.string(), assetId: z.string() },
  async ({ projectId, assetId }) => {
    await withProject(projectId, (p) => {
      const i = p.assets.findIndex((x) => x.id === assetId)
      if (i < 0) throw new Error(`找不到资产 ${assetId}`)
      p.assets.splice(i, 1)
    })
    return ok(`已删除资产 ${assetId}`)
  }
)

// ---------- 剧本结构 ----------

server.tool(
  'create_script',
  '新建一个剧本（顶层容器）',
  { projectId: z.string(), name: z.string() },
  async ({ projectId, name }) => {
    const script = await withProject(projectId, (p) => {
      const s = makeScript(name, p.scripts.length + 1)
      p.scripts.push(s)
      p.settings.activeScriptId = s.id
      return s
    })
    return ok({ created: script })
  }
)

server.tool(
  'create_episode',
  '在剧本下新建一集',
  { projectId: z.string(), title: z.string(), summary: z.string().optional(), scriptId: z.string().optional() },
  async ({ projectId, title, summary, scriptId }) => {
    const ep = await withProject(projectId, (p) => {
      const sid = pickScriptId(p, scriptId)
      const idx = p.episodes.filter((e) => e.scriptId === sid).length + 1
      const e = makeEpisode(sid, title, idx, summary ?? '')
      p.episodes.push(e)
      return e
    })
    return ok({ created: ep })
  }
)

server.tool(
  'create_scene',
  '在场次下新建一场戏（需 episodeId）',
  {
    projectId: z.string(),
    episodeId: z.string(),
    title: z.string(),
    location: z.string().optional(),
    time: z.string().optional(),
    summary: z.string().optional()
  },
  async ({ projectId, episodeId, title, location, time, summary }) => {
    const sc = await withProject(projectId, (p) => {
      if (!p.episodes.some((e) => e.id === episodeId)) throw new Error(`找不到剧集 ${episodeId}`)
      const idx = p.scenes.filter((s) => s.episodeId === episodeId).length + 1
      const s = makeScene(episodeId, title, idx, { location, time, summary })
      p.scenes.push(s)
      return s
    })
    return ok({ created: sc })
  }
)

server.tool(
  'create_shot',
  '在场次下新建一个分镜（镜头）',
  {
    projectId: z.string(),
    sceneId: z.string(),
    title: z.string(),
    description: z.string().optional().describe('画面描述'),
    dialogue: z.string().optional(),
    camera: z.string().optional().describe('运镜'),
    duration: z.number().optional().describe('时长秒'),
    characterIds: z.array(z.string()).optional(),
    assetIds: z.array(z.string()).optional()
  },
  async ({ projectId, sceneId, title, description, dialogue, camera, duration, characterIds, assetIds }) => {
    const shot = await withProject(projectId, (p) => {
      if (!p.scenes.some((s) => s.id === sceneId)) throw new Error(`找不到场次 ${sceneId}`)
      const idx = p.shots.filter((s) => s.sceneId === sceneId).length + 1
      const sh = makeShot({
        sceneId,
        title,
        index: idx,
        description,
        dialogue,
        camera,
        duration,
        characterIds,
        assetIds
      })
      p.shots.push(sh)
      return sh
    })
    return ok({ created: shot })
  }
)

server.tool(
  'add_shots',
  '批量在场次下新建多个分镜（一次提交整个分镜表，效率更高）',
  {
    projectId: z.string(),
    sceneId: z.string(),
    shots: z
      .array(
        z.object({
          title: z.string(),
          description: z.string().optional(),
          dialogue: z.string().optional(),
          camera: z.string().optional(),
          duration: z.number().optional(),
          characterIds: z.array(z.string()).optional(),
          assetIds: z.array(z.string()).optional()
        })
      )
      .describe('分镜数组')
  },
  async ({ projectId, sceneId, shots }) => {
    const created = await withProject(projectId, (p) => {
      if (!p.scenes.some((s) => s.id === sceneId)) throw new Error(`找不到场次 ${sceneId}`)
      let idx = p.shots.filter((s) => s.sceneId === sceneId).length
      const out = []
      for (const s of shots) {
        idx += 1
        const sh = makeShot({
          sceneId,
          title: s.title,
          index: idx,
          description: s.description,
          dialogue: s.dialogue,
          camera: s.camera,
          duration: s.duration,
          characterIds: s.characterIds,
          assetIds: s.assetIds
        })
        p.shots.push(sh)
        out.push({ id: sh.id, title: sh.title, index: sh.index })
      }
      return out
    })
    return ok({ created, count: created.length })
  }
)

// ---------- 删除（级联：剧本→集→场→分镜）----------

server.tool(
  'delete_shot',
  '删除一个分镜（镜头）。只删这一个分镜，不影响其它分镜。',
  { projectId: z.string(), shotId: z.string() },
  async ({ projectId, shotId }) => {
    const deleted = await withProject(projectId, (p) => {
      const i = p.shots.findIndex((x) => x.id === shotId)
      if (i < 0) throw new Error(`找不到分镜 ${shotId}`)
      p.shots.splice(i, 1)
      return true
    })
    return ok({ deleted, shotId })
  }
)

server.tool(
  'delete_scene',
  '删除一场戏（含其下所有分镜），级联删除。',
  { projectId: z.string(), sceneId: z.string() },
  async ({ projectId, sceneId }) => {
    const result = await withProject(projectId, (p) => {
      const i = p.scenes.findIndex((x) => x.id === sceneId)
      if (i < 0) throw new Error(`找不到场次 ${sceneId}`)
      p.scenes.splice(i, 1)
      const shotIds = p.shots.filter((s) => s.sceneId === sceneId).map((s) => s.id)
      p.shots = p.shots.filter((s) => s.sceneId !== sceneId)
      return { deletedShots: shotIds.length }
    })
    return ok({ deleted: true, sceneId, ...result })
  }
)

server.tool(
  'delete_episode',
  '删除一集（含其下所有场次与分镜），级联删除；若它是当前选中集会改选其它集。',
  { projectId: z.string(), episodeId: z.string() },
  async ({ projectId, episodeId }) => {
    const result = await withProject(projectId, (p) => {
      const ep = p.episodes.find((x) => x.id === episodeId)
      if (!ep) throw new Error(`找不到剧集 ${episodeId}`)
      const sceneIds = new Set(p.scenes.filter((s) => s.episodeId === episodeId).map((s) => s.id))
      const deletedScenes = sceneIds.size
      const deletedShots = p.shots.filter((s) => sceneIds.has(s.sceneId)).length
      p.episodes = p.episodes.filter((x) => x.id !== episodeId)
      p.scenes = p.scenes.filter((s) => s.episodeId !== episodeId)
      p.shots = p.shots.filter((s) => !sceneIds.has(s.sceneId))
      if (p.settings.activeEpisodeId === episodeId) {
        p.settings.activeEpisodeId = p.episodes[0]?.id ?? null
      }
      return { deletedScenes, deletedShots }
    })
    return ok({ deleted: true, episodeId, ...result })
  }
)

server.tool(
  'delete_script',
  '删除一个剧本（含其下所有集/场/分镜），级联删除；若它是当前剧集会改选其它剧本。删除最后一个剧本时不允许。',
  { projectId: z.string(), scriptId: z.string() },
  async ({ projectId, scriptId }) => {
    const result = await withProject(projectId, (p) => {
      if (!p.scripts.some((x) => x.id === scriptId)) throw new Error(`找不到剧本 ${scriptId}`)
      if (p.scripts.length <= 1) throw new Error('项目至少保留一个剧本，不能删除最后一个')
      const epIds = new Set(p.episodes.filter((e) => e.scriptId === scriptId).map((e) => e.id))
      const sceneIds = new Set(p.scenes.filter((s) => epIds.has(s.episodeId)).map((s) => s.id))
      const deleted = {
        episodes: epIds.size,
        scenes: sceneIds.size,
        shots: p.shots.filter((s) => sceneIds.has(s.sceneId)).length
      }
      p.scripts = p.scripts.filter((s) => s.id !== scriptId)
      p.episodes = p.episodes.filter((e) => e.scriptId !== scriptId)
      p.scenes = p.scenes.filter((s) => !epIds.has(s.episodeId))
      p.shots = p.shots.filter((s) => !sceneIds.has(s.sceneId))
      if (p.settings.activeScriptId === scriptId) {
        p.settings.activeScriptId = p.scripts[0]?.id ?? null
      }
      if (p.settings.activeEpisodeId && epIds.has(p.settings.activeEpisodeId)) {
        p.settings.activeEpisodeId = p.episodes[0]?.id ?? null
      }
      return deleted
    })
    return ok({ deleted: true, scriptId, ...result })
  }
)

server.tool(
  'list_shots',
  '列出分镜（可按场次过滤），返回标题/描述/台词/状态',
  { projectId: z.string(), sceneId: z.string().optional() },
  async ({ projectId, sceneId }) => {
    const p = await openProject(projectsDir, projectId)
    const shots = sceneId ? p.shots.filter((s) => s.sceneId === sceneId) : p.shots
    return ok(
      shots.map((s) => ({
        id: s.id,
        sceneId: s.sceneId,
        index: s.index,
        title: s.title,
        description: s.description,
        dialogue: s.dialogue,
        camera: s.camera,
        duration: s.duration,
        status: s.status
      }))
    )
  }
)

server.tool(
  'update_shot',
  '修改分镜字段（标题/描述/台词/运镜/时长/角色/资产）',
  {
    projectId: z.string(),
    shotId: z.string(),
    patch: z.object({
      title: z.string().optional(),
      description: z.string().optional(),
      dialogue: z.string().optional(),
      camera: z.string().optional(),
      duration: z.number().optional(),
      /** 视频生成提示词（详细版） */
      prompt: z.string().optional(),
      characterIds: z.array(z.string()).optional(),
      assetIds: z.array(z.string()).optional(),
      /** 角色位置/动作说明：资产 id -> 描述 */
      characterNotes: z.record(z.string(), z.string()).optional(),
      /** 分段参数（浅合并到 shot.segment） */
      segment: z.record(z.string(), z.any()).optional()
    })
  },
  async ({ projectId, shotId, patch }) => {
    const shot = await withProject(projectId, (p) => {
      const s = p.shots.find((x) => x.id === shotId)
      if (!s) throw new Error(`找不到分镜 ${shotId}`)
      const { segment, ...rest } = patch
      Object.assign(s, rest, { updatedAt: new Date().toISOString() })
      if (segment) s.segment = { ...(s.segment ?? {}), ...segment } as unknown as typeof s.segment
      return s
    })
    return ok({ updated: shot })
  }
)

server.tool(
  'get_shot',
  '读取单个分镜的完整信息（含提示词 prompt、角色说明、分段参数 segment、产物 outputs）',
  { projectId: z.string(), shotId: z.string() },
  async ({ projectId, shotId }) => {
    const p = await openProject(projectsDir, projectId)
    const s = p.shots.find((x) => x.id === shotId)
    if (!s) throw new Error(`找不到分镜 ${shotId}`)
    return ok(s)
  }
)

server.tool(
  'update_segment',
  '修改分镜的分段参数（画布尺寸/帧数/时长/续接/阶段开关/放大/插帧）。只传要改的字段，其余保持原样。',
  {
    projectId: z.string(),
    shotId: z.string(),
    patch: z
      .object({
        width: z.number().optional(),
        height: z.number().optional(),
        ratio: z.string().optional(),
        durationSec: z.number().optional(),
        frames: z.number().optional(),
        fps: z.number().optional(),
        genMode: z.enum(['t2v', 'ref2va', 'video']).optional(),
        contMode: z.enum(['none', 'latent', 'video']).optional(),
        contFrames: z.number().optional(),
        refImageSize: z.number().optional(),
        refVideoSize: z.number().optional(),
        stages: z
          .object({
            first: z.boolean().optional(),
            second: z.boolean().optional(),
            third: z.boolean().optional(),
            superRes: z.boolean().optional()
          })
          .optional(),
        upscale: z.record(z.string(), z.any()).optional(),
        rife: z.record(z.string(), z.any()).optional()
      })
      .describe('要修改的分段字段')
  },
  async ({ projectId, shotId, patch }) => {
    const shot = await withProject(projectId, (p) => {
      const s = p.shots.find((x) => x.id === shotId)
      if (!s) throw new Error(`找不到分镜 ${shotId}`)
      const cur = s.segment ?? ({} as Record<string, unknown>)
      const { upscale, rife, stages, ...rest } = patch as Record<string, unknown>
      // 时长 / 帧率 / 帧数三者保持联动（与渲染层 SpecPanel 同一口径：17k+5 网格）
      const segPatch = rest as Record<string, unknown>
      if (segPatch.durationSec !== undefined || segPatch.fps !== undefined || segPatch.frames !== undefined) {
        const fps = Number(segPatch.fps ?? cur.fps ?? 24) || 24
        // 内联 alignFrames（17k+5 网格）：MCP 服务器须脱离 Electron 独立运行，
        // 不能 import renderer/main 的实现；与 src/renderer/src/lib/segment.ts 同口径
        const align = (n: number): number => {
          let v = Math.max(5, Math.round(n))
          while (v % 17 !== 5) v += 1
          return v
        }
        if (segPatch.frames !== undefined) {
          const af = align(Number(segPatch.frames) || 0)
          segPatch.frames = af
          segPatch.durationSec = Math.round(((af - 1) / fps) * 100) / 100
        } else {
          const d = Number(segPatch.durationSec ?? cur.durationSec ?? 5) || 5
          segPatch.frames = align(d * fps + 1)
          segPatch.durationSec = d
        }
        segPatch.fps = fps
      }
      s.segment = {
        ...cur,
        ...rest,
        ...(stages ? { stages: { ...((cur as { stages?: object }).stages ?? {}), ...(stages as object) } } : {}),
        ...(upscale ? { upscale: { ...((cur as { upscale?: object }).upscale ?? {}), ...(upscale as object) } } : {}),
        ...(rife ? { rife: { ...((cur as { rife?: object }).rife ?? {}), ...(rife as object) } } : {})
      } as unknown as typeof s.segment
      s.updatedAt = new Date().toISOString()
      return s
    })
    return ok({ updated: shot.id, segment: shot.segment })
  }
)

// ---------- 记忆库（项目长期记忆）----------

server.tool(
  'list_memory',
  '列出项目的记忆库文件（世界观/角色/风格/连续性/决策日志），返回是否已填写',
  { projectId: z.string() },
  async ({ projectId }) => {
    const list = await listMemory(memoryDirOf(projectId))
    return ok(list)
  }
)

server.tool(
  'read_memory',
  '读取某类项目记忆的完整内容（AI 开工前应先读，才能"记住"项目设定）',
  {
    projectId: z.string(),
    key: z.enum(['world', 'characters', 'style', 'continuity', 'decisions']).describe('记忆类别')
  },
  async ({ projectId, key }) => {
    const def = memoryFileOf(key)
    if (!def) throw new Error(`未知记忆类别：${key}`)
    const content = await readMemory(memoryDirOf(projectId), key)
    return ok({ key, label: def.label, content: content || '（尚未填写）' })
  }
)

server.tool(
  'write_memory',
  '覆盖写入某类项目记忆（世界观/角色/风格/连续性）。决策日志请用 append_decision。',
  {
    projectId: z.string(),
    key: z.enum(['world', 'characters', 'style', 'continuity']).describe('记忆类别（不含 decisions）'),
    content: z.string().describe('完整的 markdown 内容')
  },
  async ({ projectId, key, content }) => {
    await writeMemory(memoryDirOf(projectId), key, content)
    return ok(`已写入 ${memoryFileOf(key)?.label ?? key}`)
  }
)

server.tool(
  'append_decision',
  '向决策日志追加一条带时间戳的决策（只追加不覆盖，形成长期历史）',
  { projectId: z.string(), text: z.string().describe('本次的决定/结论') },
  async ({ projectId, text }) => {
    await appendMemory(memoryDirOf(projectId), 'decisions', text)
    return ok(`已追加决策：${text.slice(0, 60)}`)
  }
)

// ---------- H3 技能（forest-laoli-h3）----------

server.tool(
  'get_h3_skill',
  '读取内置 H3 短剧技能主规则（SKILL.md 全文）。AI 写 H3 分镜/提示词前应先读它。',
  {},
  async () => {
    const md = await readSkillMain(skillsRoot)
    return ok(md || '（未找到内置 H3 技能）')
  }
)

server.tool('list_h3_references', '列出 H3 技能可用的参考规则（配合 read_h3_reference 读取）', {}, async () => {
  const refs = await listSkillRefs(skillsRoot)
  return ok(refs.map((r) => r.name))
})

server.tool(
  'read_h3_reference',
  '读取一条 H3 技能参考规则全文（如 h3-format / h3-lexicon-cleanup / camera-movement / spatial-anchor-and-hold）',
  { name: z.string() },
  async ({ name }) => {
    const content = await readSkillRef(skillsRoot, name)
    return ok(content || `（未找到规则 ${name}）`)
  }
)

// ---------- 启动 ----------

async function main(): Promise<void> {
  if (process.env.JXGF_MCP_HTTP === '1') {
    // 【豆包连接器】Streamable HTTP（stateful session）：豆包填 http://127.0.0.1:<port>/mcp 即可
    const port = Number(process.env.JXGF_MCP_PORT || 17890)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => crypto.randomUUID() })
    await server.connect(transport)
    const httpServer = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', `http://127.0.0.1:${port}`)
      if (url.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, service: 'jingxu-mcp', tools: 'ready' }))
        return
      }
      if (url.pathname !== '/mcp') {
        res.writeHead(404).end()
        return
      }
      try {
        await transport.handleRequest(req, res)
      } catch (err) {
        console.error('[jingxu-mcp] http error:', err)
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: String((err as Error)?.message ?? err) }))
      }
    })
    httpServer.listen(port, '127.0.0.1', () => {
      console.error(`[jingxu-mcp] HTTP ready at http://127.0.0.1:${port}/mcp (health: /health)`)
      console.error(`[jingxu-mcp] projectsDir=${projectsDir}`)
    })
    return
  }
  const transport = new StdioServerTransport()
  await server.connect(transport)
  // 注意：stdio 模式下 stdout 属于协议通道，日志必须走 stderr
  console.error(`[jingxu-mcp] ready (stdio). projectsDir=${projectsDir}`)
}

main().catch((err) => {
  console.error('[jingxu-mcp] fatal:', err)
  process.exit(1)
})
