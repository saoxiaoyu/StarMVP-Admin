# StarMVP Admin

StarMVP Admin 是一个基于微信原生小程序和云开发的校园活动管理端。超级管理员可发布活动、审核签到、管理用户和徽章、发放奖励及管理授权。活动管理员登录后从「用户」页进入扫码核销。

![管理端登录示意和五个功能页](docs/images/admin-overview.png)

## 快速开始

需要 [微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)、自己的小程序 AppID、一个与该 AppID 关联的微信云开发环境，以及 Node.js 20 或更高版本。实际登录还需要能发送邮件的 SMTP 账号。

![从导入仓库到首次登录的四个步骤](docs/images/setup-flow.png)

### 1. 下载并导入

~~~bash
git clone https://github.com/saoxiaoyu/StarMVP-Admin.git
cd StarMVP-Admin
npm run setup
~~~

安装命令从 SheetJS 官方 CDN 下载固定版本并校验 SHA-256，为 Excel 导入分包准备本地解析器。下载受限时，可先取得同版本的[完整构建文件](https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js)，再运行 `npm run setup -- ./xlsx.full.min.js`，同样会检查校验值。

用微信开发者工具导入包含 `project.config.json` 的仓库根目录。把该文件的 `appid` 改成你的 AppID，再选择微信云开发。仓库默认的 `touristappid` 可用于查看登录界面，云功能需要正式 AppID。修改后的项目配置留在本地。

### 2. 连接云开发

在开发者工具打开「云开发」，创建文档型数据库环境或选择已有测试环境。从控制台复制环境 ID，填入 [miniprogram/config.js](miniprogram/config.js)。如需通过学号添加活动管理员，把 `schoolEmailDomain` 改成自己的学校邮箱域，只写域名，例如 `school.example`。

| 配置 | 位置 | 用途 |
| --- | --- | --- |
| `appid` | `project.config.json` | 微信小程序身份 |
| `cloudEnvId` | `miniprogram/config.js` | 前端要连接的云开发环境 |
| `schoolEmailDomain` | `miniprogram/config.js` | 将学号拼为活动管理员邮箱 |
| `SCHOOL_EMAIL_DOMAIN` | `manageAdmin` 云函数环境变量 | 校验活动管理员邮箱，填与前端一致的域名 |

在云数据库新建以下集合。登录所需的三个集合可以先建，其余集合在首次验证业务功能前创建。

| 用途 | 集合 |
| --- | --- |
| 管理员登录 | `admins`、`verify_codes`、`admin_sessions` |
| 用户与奖励 | `users`、`points_history`、`warehouse` |
| 活动与审批 | `activities`、`approve_queue`、`checkin_logs` |
| 操作记录和可选排行任务 | `operation_logs`、`ladder_cache` |

管理端通过云函数读写数据库。在独立 Admin 环境中，将这些集合设为仅管理端可读写。活动封面和徽章图片会从小程序上传到云存储，需按部署环境授权写入 `activities/`、`badges/custom/`，并允许业务页面读取对应图片。如果查询提示需要索引，按云函数日志里给出的字段和排序方向添加索引。[云开发环境文档](https://docs.cloudbase.net/quick-start/create-env)

### 3. 部署云函数

在开发者工具中将 `cloudfunctions/` 关联到步骤 2 的同一个环境。右键对应的函数目录，选择「上传并部署：云端安装依赖」。先部署登录组，再按需要部署其余功能。函数名使用目录名，`_shared/` 供维护公共逻辑。仓库中已带每个函数部署所需的本地辅助文件。修改公共逻辑后可运行 `npm run sync-cloud-helpers` 同步授权、审批和徽章辅助模块。[云函数部署文档](https://docs.cloudbase.net/cloud-function/quick-start)

| 功能 | 云函数 |
| --- | --- |
| 登录与会话恢复 | `sendAdminCode`、`adminLogin`、`getAdminLaunchData` |
| 审批 | `getApproveQueue`、`approveCheckin` |
| 用户、发奖与核销 | `manageUsers`、`assignReward`、`cryptoStarCode`、`scanRedeem` |
| 活动发布和管理 | `publishActivity`、`manageActivities` |
| 徽章仓库 | `getWarehouse`、`createBadge`、`archiveBadge` |
| 活动管理员授权 | `manageAdmin` |
| 定时清理邮件验证码 | `cleanVerifyCodes`，按需启用目录中的定时触发器 |

在云函数控制台设置环境变量并保存，使新配置生效。

| 云函数 | 环境变量 | 填写说明 |
| --- | --- | --- |
| `sendAdminCode` | `SMTP_HOST`、`SMTP_USER`、`SMTP_PASS` | SMTP 主机、完整发件邮箱、SMTP 授权码或密码 |
| `sendAdminCode` | `SMTP_PORT` | 可选，默认 `465`。填写 `587` 时使用 STARTTLS |
| `manageAdmin` | `SCHOOL_EMAIL_DOMAIN` | 学校邮箱的域名，与前端 `schoolEmailDomain` 一致 |
| `cryptoStarCode` | `STAR_CODE_SECRET` | 自行生成并保管的随机密钥。扫码核销需有能生成配套星码的用户端 |

源码还附有供配套用户端使用的云函数，例如 `sendVerifyEmail`、`confirmVerify`、`submitCheckinFromUser` 和排行任务。独立体验 Admin 时可跳过。接入自有用户端时，两端应指向同一个业务环境或经过授权的共享环境。启用用户邮箱登录时，`sendVerifyEmail` 还需要同一组 SMTP 参数和 `SCHOOL_EMAIL_DOMAIN`，`confirmVerify` 需要相同的 `SCHOOL_EMAIL_DOMAIN`。测试注册应使用能收信的邮箱。

### 4. 首次登录

1. 进入云数据库的 `admins` 集合，新增以下记录，把示例邮箱替换为自己能收信的邮箱。文档 ID 可由云数据库生成。每个邮箱只保存一条授权记录。

   ~~~json
   {
     "email": "admin@example.com",
     "name": "演示管理员",
     "role": "super",
     "isActive": true,
     "authVersion": 0
   }
   ~~~

2. 编译小程序，在登录页填写该邮箱，点「获取口令」，输入邮件中的 6 位验证码，再点「授权登录」。
3. 登录后先试一次发布活动或创建徽章。要测试活动管理员授权、审核或发奖，先在 `users` 中准备配套用户端注册的测试账户。批量发奖在「用户」页进入 Excel 导入，可选择 `.xlsx`、`.xls` 或 `.csv` 文件，确认学号列和预览名单后再提交。包含前导零的学号请在表格中存为文本。

## 常见问题

| 现象 | 排查位置 |
| --- | --- |
| 云开发入口不可用或提示非法环境 | 检查正式 AppID、环境归属或关联关系，以及 `cloudEnvId` |
| `cloud.callFunction` 提示找不到函数 | 查看同一云环境下的函数列表，确认目录名与部署名一致 |
| 提示邮箱非管理员 | 检查 `admins` 中邮箱是否唯一、`isActive` 是否为 `true` |
| 验证码邮件收不到 | 检查 SMTP 配置、邮箱的 SMTP 授权、垃圾邮件和 `sendAdminCode` 日志 |
| 添加活动管理员失败 | 核对两端邮箱域是否一致，以及该学号在 `users` 中是否只有一条注册记录 |
| 编译提示找不到 `xlsx.full.min.js` | 在仓库根目录运行 `npm run setup` |

## 目录和测试

~~~text
miniprogram/     小程序、页面和奖励导入分包
cloudfunctions/  云函数及共享辅助逻辑
docs/images/     配置流程和界面示意图
scripts/         依赖准备、测试和云函数辅助文件同步
~~~

运行 `npm test` 可验证管理员授权、批次重试、Excel 解析和页面状态等逻辑。本地测试使用模拟数据库。邮件送达、云权限和真机操作需要在自己的测试环境验证。

## 许可证

项目源码采用 [MIT 许可证](LICENSE)。本地安装的 [SheetJS Community Edition](https://docs.sheetjs.com/docs/getting-started/installation/standalone/) 采用 [Apache-2.0](miniprogram/subpkg/rewards/lib/LICENSE.sheetjs)。
