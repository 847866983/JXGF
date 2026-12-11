// ESLint 扁平配置（ESLint 9+ / 10+）。
// 目标：先接住「会真出问题」的规则（hooks 顺序、未使用变量、类型泄漏），
// 不做风格审判 —— 格式交给 Prettier，不在这里吵架。
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

export default tseslint.config(
  {
    ignores: [
      'out/**',
      'dist/**',
      'release/**',
      'release-*/**',
      'node_modules/**',
      'logs/**',
      '_backup-workflows/**',
      'scripts/_archive/**',
      // 构建产物与临时文件
      '**/*.d.ts'
    ]
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        // 渲染进程（浏览器）
        window: 'readonly',
        document: 'readonly',
        navigator: 'readonly',
        localStorage: 'readonly',
        crypto: 'readonly',
        fetch: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        structuredClone: 'readonly',
        AbortController: 'readonly',
        AbortSignal: 'readonly',
        URL: 'readonly',
        Blob: 'readonly',
        FileReader: 'readonly',
        HTMLElement: 'readonly',
        HTMLDivElement: 'readonly',
        HTMLButtonElement: 'readonly',
        HTMLTextAreaElement: 'readonly',
        HTMLInputElement: 'readonly',
        HTMLSelectElement: 'readonly',
        Element: 'readonly',
        Node: 'readonly',
        KeyboardEvent: 'readonly',
        MouseEvent: 'readonly',
        Event: 'readonly',
        RequestInit: 'readonly',
        Response: 'readonly',
        process: 'readonly'
      }
    },
    rules: {
      ...reactHooks.configs.recommended.rules,

      // 【重要】hooks 顺序错会让整页崩（"Rendered fewer hooks than expected"）。
      // Director.tsx 里已有手工 eslint-disable 注释，就是踩过这个坑。
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',

      // 未使用变量：留个下划线前缀的逃生口（解构参数常用）
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }
      ],

      // 显式 any 降级为警告：项目里有大量 ComfyUI 工作流 JSON，类型天然是 unknown/any
      '@typescript-eslint/no-explicit-any': 'warn',

      // 这些在 Electron 项目里噪音太大，关掉
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-unsafe-function-type': 'off',
      'no-empty': ['warn', { allowEmptyCatch: true }],

      // ---- 以下是 eslint-plugin-react-hooks v7 新增的「性能/风格」规则 ----
      // 它们不是正确性 bug，但会命中 14+ 处既有代码。整改需要逐个重构 effect，
      // 属于独立任务；先降级为警告，不阻塞 CI，也不自动改刚合并的代码。
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/use-memo': 'warn',
      'preserve-caught-error': 'warn',
      'no-useless-assignment': 'warn'
    }
  },

  {
    // 主进程 / MCP / 脚本：Node 环境
    files: ['src/main/**/*.ts', 'src/mcp/**/*.ts', 'src/preload/**/*.ts', 'scripts/**/*.{ts,mts,mjs}'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        structuredClone: 'readonly',
        AbortController: 'readonly',
        AbortSignal: 'readonly',
        URL: 'readonly',
        fetch: 'readonly'
      }
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off'
    }
  },

  {
    // 根目录配置文件：CommonJS / Node 脚本
    files: [
      '*.js',
      '*.cjs',
      '*.mjs',
      'tailwind.config.js',
      'postcss.config.js',
      'electron.vite.config.ts',
      'scripts-fix-links.js'
    ],
    languageOptions: {
      globals: {
        module: 'readonly',
        require: 'readonly',
        exports: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly'
      }
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-unused-vars': 'off'
    }
  }
)
