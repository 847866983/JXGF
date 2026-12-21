/**
 * 扫描 ComfyUI models 目录，生成可公开上传的模型名称清单（只含相对路径与大小，不含本机绝对路径）。
 *
 * 用法：
 *   node scripts/generate-model-list.mjs <modelsDir> [output.md]
 */
import fs from 'node:fs'
import path from 'node:path'

const EXTS = new Set(['.safetensors', '.ckpt', '.gguf', '.pth', '.pkl', '.pt'])
const root = process.argv[2] || process.env.COMFY_MODELS_DIR
const outPath = process.argv[3] || 'docs/本地模型清单.md'

if (!root) {
  console.error('用法: node scripts/generate-model-list.mjs <ComfyUI/models 目录> [输出 Markdown 路径]')
  process.exit(1)
}
if (!fs.existsSync(root)) {
  console.error(`模型目录不存在: ${root}`)
  process.exit(1)
}

/** @param {number} bytes */
function fmtSize(bytes) {
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${gb.toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`
}

/** @type {{ rel: string, bytes: number, group: string }[]} */
const files = []
const walk = (dir, rel = '') => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${entry.name}` : entry.name
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, r)
      continue
    }
    if (!EXTS.has(path.extname(entry.name).toLowerCase())) continue
    if (/^put_/i.test(entry.name)) continue
    const st = fs.statSync(full)
    if (!st.isFile()) continue
    files.push({ rel: r, bytes: st.size, group: rel.split('/')[0] || '(根目录)' })
  }
}
walk(root)
files.sort((a, b) => a.rel.localeCompare(b.rel, 'zh-CN'))

const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0)
const groups = new Map()
for (const f of files) {
  if (!groups.has(f.group)) groups.set(f.group, [])
  groups.get(f.group).push(f)
}

const esc = (s) => s.replace(/\|/g, '\\|')
const lines = [
  '# 本地模型清单',
  '',
  `> 生成时间：${new Date().toISOString().slice(0, 10)} ｜ 扫描：ComfyUI/models 实际文件`,
  `> 合计：**${files.length} 个模型文件，${fmtSize(totalBytes)}**`,
  '> 说明：路径均相对于 `ComfyUI/models/`，不含本机绝对路径；用于核对工作流所需模型与部署位置。',
  ''
]
for (const [group, list] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'))) {
  const bytes = list.reduce((sum, f) => sum + f.bytes, 0)
  lines.push(`## ${group}（${list.length} 个 · ${fmtSize(bytes)}）`, '')
  lines.push('| 大小 | 相对路径 |', '| --- | --- |')
  for (const f of list) lines.push(`| ${fmtSize(f.bytes)} | \`${esc(f.rel)}\` |`)
  lines.push('')
}

fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, `${lines.join('\n').trimEnd()}\n`, 'utf8')
console.log(`generated: ${outPath} (${files.length} files, ${fmtSize(totalBytes)})`)
