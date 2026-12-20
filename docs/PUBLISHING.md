# 发布到 GitHub · Publishing Guide

这个目录已经是一个**独立的 Git 仓库**（`main` 分支，首个提交 `feat: initial public release v0.1.0`，标签 `v0.1.0`），并且已经过滤掉 `data/settings.json`、会话、日志、`runtime/` 与个人运行素材。

> **当前状态（2026-12-20）：已发布** — <https://github.com/xiao9982020/poji-launcher>
> 本地 `origin` 已指向该仓库，`main` 与 `v0.1.0` 已推送。后续更新只需 `git add/commit` 后 `git push origin main --tags`（如认证过期，执行 `gh auth login` 或使用 GitHub 网页/Token）。下面的“首次创建仓库”步骤保留作为迁移/重建参考。

> 为什么不在原工作目录直接 `git init`？
> 原开发目录包含你的 API Key、私人会话、测试截图、便携 Python（约 340 MB）和运行期素材。为了不把这些带上 GitHub，公开版本被整理到独立的 `poji-launcher/` 目录；原目录可以继续作为本地开发/使用环境。

## 1. 创建 GitHub 仓库

### 方式 A：网页（推荐，不需要安装工具）

1. 打开 <https://github.com/new>。
2. Repository name 填 `poji-launcher`；选择 **Public**；**不要**勾选 “Add a README / .gitignore / license”（本仓库已有）。
3. 创建后复制仓库地址，例如 `https://github.com/<username>/poji-launcher.git`。

然后在本目录执行：

```bash
git remote add origin https://github.com/<username>/poji-launcher.git
git push -u origin main --tags
```

### 方式 B：GitHub CLI

```bash
# 先登录（浏览器授权）
gh auth login

# 在当前目录创建公开仓库并推送
gh repo create poji-launcher --public --source . --remote origin --push \
  --description "Local-first AI character studio: dual-role stage, Scratch-like automation, CRT/film/VCD filters and AI scene generation"
git push --tags
```

## 2. 推送前检查

```bash
git status                    # 应干净
git log --oneline --decorate  # 应有 v0.1.0
git ls-files | grep -E "settings\.json$|sessions/|stories/|runtime/" || true
```

- 只有 `data/settings.example.json` 会被跟踪；`data/settings.json` 已被 `.gitignore` 排除。
- 如果之后你修改了代码，先在 `poji-launcher/` 里测试，再提交。

## 3. 建议的仓库设置

- **About**：
  - Description：`Local-first AI character studio with dual-role stage, Scratch-like automation, CRT/film/VCD filters, and AI scene generation.`
  - Topics：`ai`, `roleplay`, `character-chat`, `local-first`, `crts`, `filters`, `scratch`, `vanilla-js`, `python`, `windows`
- **Features**：开启 Issues；Actions 默认已启用（`CI` 会跑 Python 语法、单元测试和 JS 语法检查）。
- **Releases**：创建 `v0.1.0` Release，正文可直接用 `CHANGELOG.md` 的 `[0.1.0]` 段落。
- **Security**：启用 Private vulnerability reporting（对应 `SECURITY.md`）。

## 4. 推送之后

- 将 README 中的 `git clone <你的仓库地址>` 替换为真实地址（可选）。
- **不要**因为“已经公开”就把原工作目录的 `data/settings.json`、会话或本地素材直接复制进仓库；如确需示例，请脱敏。
- 如果误提交了 Key：立刻去服务商控制台吊销并轮换，然后清理 Git 历史（`git filter-repo`）并强制推送；仅删除文件不够。
- 提醒：示例角色立绘是演示素材，商业使用前确认权利（见 `NOTICE.md`）。

## 5. 常见问题

**git push 提示认证失败**
- 使用 GitHub 网页创建仓库时，HTTPS 推送需要 Personal Access Token（classic 或 fine-grained，至少 `repo` 权限）或 GitHub CLI 登录。
- 推荐直接安装 [GitHub CLI](https://cli.github.com/)，`gh auth login` 后用方式 B。

**想撤销本地提交 / 重建仓库**

```bash
# 谨慎：会丢失本地 git 历史，但不会删除工作文件
rm -rf .git
git init -b main
git add .
git commit -m "feat: initial public release v0.1.0"
git tag -a v0.1.0 -m "Poji launcher v0.1.0"
```

**如何同步之后的改动**
- 公开仓库是当前代码的快照；后续开发请在 `poji-launcher/` 里改，或把原目录的代码/文档改动手动同步过来，再提交推送。务必不要把原目录的 `data/`、`runtime/`、`static/assets/uploads/`、`static/assets/audio/` 或 `static/assets/screenshots/` 一并同步。
