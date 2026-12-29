@echo off
chcp 65001 >nul
setlocal EnableExtensions
title X 帖子收藏助手 - 本地 Helper

set "SCRIPT_DIR=%~dp0"
set "NODE_EXE="

if defined XPC_NODE if exist "%XPC_NODE%" set "NODE_EXE=%XPC_NODE%"
if not defined NODE_EXE (
  where node >nul 2>nul
  if not errorlevel 1 set "NODE_EXE=node"
)
if not defined NODE_EXE if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE_EXE goto :no_node

if not exist "%SCRIPT_DIR%server.mjs" goto :no_server

echo 正在启动 X 帖子收藏助手 - 本地 Helper...
echo 首次使用请先运行 login.cmd 登录 X；Helper 运行时按 Ctrl+C 停止。
echo.
"%NODE_EXE%" "%SCRIPT_DIR%server.mjs" %*
set "EXIT_CODE=%ERRORLEVEL%"

if "%EXIT_CODE%"=="0" goto :done
if "%EXIT_CODE%"=="130" goto :done
if "%EXIT_CODE%"=="-1073741510" goto :done
if "%EXIT_CODE%"=="3221225786" goto :done

echo.
echo Helper 已退出，退出代码 %EXIT_CODE%。请查看上面的错误信息或 helper.log。
pause
goto :done

:no_node
echo.
echo [错误] 找不到 Node.js（需要 20 或更高版本）。
echo 请安装 Node.js 并加入 PATH，或设置环境变量 XPC_NODE 指向 node.exe。
echo DSH runtime 的 Node 通常位于：
echo   %%USERPROFILE%%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe
echo.
pause
endlocal & exit /b 1

:no_server
echo.
echo [错误] 找不到 server.mjs：%SCRIPT_DIR%server.mjs
echo 请确认 helper 目录完整，不要只复制 .cmd 文件。
echo.
pause
endlocal & exit /b 1

:done
endlocal & exit /b %EXIT_CODE%
