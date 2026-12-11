@echo off
chcp 936 >nul
title MCP HTTP 服务 - 镜序工坊
cd /d "%~dp0"
echo ============================================
echo   镜序工坊 MCP 连接器 (HTTP) 启动器
echo ============================================
echo.
echo 本窗口保持打开 = MCP 服务运行中
echo 豆包连接器 URL: http://127.0.0.1:17890/mcp
echo 传输类型: HTTP (Streamable HTTP)
echo 自定义 Header: 无需填写
echo.
echo 关闭本窗口即停止服务。
echo ============================================
echo.

set "JXGF_MCP_HTTP=1"
set "JXGF_MCP_PORT=17890"

rem 开发布局：out/mcp/server.mjs + 系统 Node
if exist "%~dp0out\mcp\server.mjs" (
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "%~dp0out\mcp\server.mjs"
  goto :END
)

rem 打包布局：resources/mcp/server.mjs + 软件自带 Electron 运行时
if exist "%~dp0resources\mcp\server.mjs" (
  if exist "%~dp0镜序工坊.exe" (
    set "ELECTRON_RUN_AS_NODE=1"
    "%~dp0镜序工坊.exe" "%~dp0resources\mcp\server.mjs"
    goto :END
  )
)

echo [错误] 找不到 MCP server.mjs。请先运行 npm run build:mcp。
:END
pause
