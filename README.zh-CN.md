# StackMixer

**两个 PR 单独测试都过了，一起运行却把 $103.20 算成了 $1.03。** 两次结账请求都返回了 HTTP 200。

StackMixer 可以把本地不同仓库、不同 Git worktree 的服务组合起来，在合并前打开两个真实预览，批量查出哪些版本组合会出错。

[English](README.md) · [配置参考](docs/workspace.md) · [CLI 与 SDK](docs/automation.md) · [持续集成](https://github.com/shenwen2000/stackmixer/actions/workflows/ci.yml)

![组合面板上的两个真实预览显示不同的订单价格](docs/images/board-zh.png)

## 一分钟试玩

准备 **Node.js 24 或更新版本**。演示在本机运行，不用注册账号、安装 Docker 或配置模型密钥。

```sh
npx --yes https://github.com/shenwen2000/stackmixer/releases/download/v0.1.0/stackmixer-0.1.0.tgz demo
```

用 PowerShell 时也可把 `npx` 写成 `npx.cmd`。浏览器打开终端显示的 **Studio** 地址。点击右上角语言按钮可切换中文。

1. 进入「组合矩阵」。商品服务新分支 `feat/money` 和结账服务新分支 `feat/coupon` 各自与主线兼容。四格中只有这两个分支同时启用时变红。
2. 打开红格检查断言。商品服务新增了以美元表示的金额字段，结账服务读到后当成美分。期望是 `10320` 美分，实际只有 `103`。
3. 回到「组合面板」，点击「试用 fix/units」。只切换结账服务，重新跑同一条检查，两个预览都显示 $103.20。打开历史可以切回出错版本。

示例会启动 4 个服务的 7 个真实进程。为方便离线体验，示例中的分支名对应[内置的不同实现](examples/orbit/service.mjs)，修复分支也已写好。[双仓库集成测试](tests/git-cli.test.mjs)会实际创建并运行独立 Git 工作树。按 Ctrl+C 结束演示。

## 从源码运行

```sh
git clone https://github.com/shenwen2000/stackmixer.git
cd stackmixer
npm ci
npm run build
npm run demo
```

从源码目录运行时，下文的 `stackmixer` 可替换成 `node dist/cli.js`。也可以从 GitHub Release 安装全局命令。项目目前通过 GitHub 分发，未在 npm 注册表发布同名包。

```sh
npm install -g https://github.com/shenwen2000/stackmixer/releases/download/v0.1.0/stackmixer-0.1.0.tgz
```

## 用两个真实 Git 仓库复现故障

构建明明失败了，为什么徽章却是绿色？API 分支新增了每项检查的结果，前端分支只读第一项。编译成功、测试失败时，两个分支各自搭配主线都正常，组合起来就会报错。

在 `main` 分支按上面的步骤从源码构建后，运行 **`npm run lab`**。这个[双仓库示例](recipes/badges/README.md)使用 Git 创建两个本地仓库和三个关联工作树。也可以运行 `npm run lab -- --python python3`，让 Python 提供 API、Node 提供前端。在 Windows 上可将 `python3` 换成 `python` 或解释器路径。

1. 打开「组合矩阵」，检查唯一的红格。两次请求都返回 200，但徽章状态断言失败。
2. 回到「组合面板」，在两个预览中点击「加载」。右侧徽章错误地显示 `passed`，下方的构建状态仍是 `Overall failed`。
3. 只把 Candidate 的 Dashboard 切到 `fix/overall`。徽章正确显示 `failed`，再次运行检查就会通过。可在「工作树」查看实际分支和提交。

在终端按回车或 Ctrl+C 停止双仓库示例。终端打印的临时目录会保留，方便检查每个提交或自行修改代码。

## 接入正在运行的前后端

假设前端在 5173 端口，两个 API 分别在 3100 和 3101 端口。确保前端使用 `/api/cart` 等同源相对路径。

```sh
stackmixer quick web:5173 api@main:3100 api@next:3101
```

会得到两个独立的预览地址，使用相同前端，`/api` 分别走两个 API。工作台可热切换服务版本、查看每个请求的目标、注入延迟、模拟错误码。退出后，自己启动的服务继续运行。

## 两个 agent 改了两个仓库

```sh
stackmixer scan web=../storefront api=../orders --save
```

它会读取现有 Git worktree，识别 npm 的 `dev`、`start` 脚本和常见 Node 服务入口，生成 `stackmixer.json`。扫描时不会执行建议的启动命令。检查路径、前缀和命令，安装工作树依赖，确保每个托管服务使用分配到的 `PORT`。其他语言可手动配置启动命令。

```sh
stackmixer doctor
stackmixer up
```

通过 `stackmixer attach api agent-b ../orders-agent-b` 接入现有工作树，或通过 `stackmixer checkout api candidate feature/discount` 创建指向特定提交的分离工作树。修改配置后，重新启动工作台。

## 在 CI 中测试组合

```sh
stackmixer matrix --example --scenario checkout --axis catalog=main,money --axis checkout=main,coupon --html report.html
```

这个演示命令会**故意返回退出码 1**。把 `coupon` 换成 `compat` 再跑即可验证修复。报告可以离线打开，也支持 `--junit results.xml` 和 `--json runs.json`。

在场景库中编排多步请求，把上一步返回的字段传给下一步，再校验状态码、JSON 值和响应时间。矩阵最多支持 4 个服务维度、24 种组合。即使断言全部通过，如果某个维度的上游实际没有响应，这格仍会标成「未验证」。

## 使用边界

- 只有经过预览网关的请求才会分流。写死的绝对 API 地址、服务间的内部调用和浏览器缓存命中可能绕过网关。
- 不同端口不隔离 Cookie、数据库、消息队列或文件。写入型场景请用测试数据，可用 `{{runId}}` 区分每次运行。
- 路由历史不保存代码或数据库快照。工作树显示最近检测到的 Git 信息，无法证明外部进程实际加载的代码。
- 托管服务以当前用户权限执行配置中的命令。请只运行可信代码，不要把工作台公开到网络。分享报告前请检查敏感字段。详见[安全说明](SECURITY.md)。

[技术架构](docs/architecture.md) · [贡献指南](CONTRIBUTING.md) · [路线图](docs/roadmap.md) · [MIT 许可证](LICENSE)
