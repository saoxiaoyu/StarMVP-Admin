# StarMVP Admin

StarMVP Admin 是一个用微信原生小程序和微信云开发实现的校园活动管理端，支持活动发布、签到审批、用户检索、扫码核销、徽章管理和 Excel 批量发奖。

## 运行截图

| 登录 | 签到单审批 |
| --- | --- |
| ![管理员邮箱验证码登录](docs/images/login.png) | ![签到单审批，个人和活动信息已打码](docs/images/approval.png) |

| 活动发布 | 徽章锻造 | Excel 批量空投 |
| --- | --- | --- |
| ![发布新活动表单](docs/images/publish.png) | ![徽章锻造表单](docs/images/badge-forge.png) | ![选择 Excel 文件和设置发奖内容](docs/images/excel-import.png) |

页面由微信开发者工具模拟器截取。审批截图中的姓名、学号、活动名称、提交时间和人数已打码。

- [本地预览](#1-本地预览)
- [部署自己的云环境](#2-部署自己的云环境)
- [首次登录与权限](#3-首次登录与权限)
- [业务操作](#4-业务操作)
- [验证和排错](#5-验证和排错)

## 1. 本地预览

准备 [微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html) 和 Node.js 20 或以上版本。

~~~bash
git clone https://github.com/saoxiaoyu/StarMVP-Admin.git
cd StarMVP-Admin
npm run setup
npm test
~~~

1. 在微信开发者工具选择「导入项目」，选择含有 `project.config.json` 的仓库根目录。
2. 只想打开登录页时，可沿用默认游客模式 `touristappid`。需要收取验证码和登录时，使用步骤 2 配置正式 AppID 和云环境。
3. 点击「编译」。如果使用自定义编译模式，将启动页面选为 `pages/login/login`。

`npm run setup` 会下载 SheetJS 0.20.3 的完整构建并校验 SHA-256，供本地 Excel 解析使用。网络受限时，可先下载[同版本文件](https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js)，再运行 `npm run setup -- "/path/to/xlsx.full.min.js"`。同一份文件通过校验后会直接复用。

## 2. 部署自己的云环境

### 2.1 配置小程序

1. 将 `project.config.json` 的 `appid` 改为你有管理权限的正式小程序 AppID。重新导入或确认开发者工具项目详情显示的是该 AppID。
2. 在开发者工具打开「云开发」，创建或选择与该 AppID 关联的文档型数据库环境。将环境 ID 填入 `miniprogram/config.js` 的 `cloudEnvId`。
3. 如果要通过学号任命活动管理员，把 `schoolEmailDomain` 改成你使用的学校邮箱域，只填域名，例如 `school.example`。稍后在 `manageAdmin` 环境变量填相同值。
4. 提交代码前将本地 AppID 和环境 ID 恢复为仓库中的占位配置。SMTP 授权码和星码密钥只填云函数环境变量。

| 文件 | 字段 | 示例或来源 |
| --- | --- | --- |
| `project.config.json` | `appid` | 微信公众平台的小程序 AppID |
| `miniprogram/config.js` | `cloudEnvId` | 云开发控制台的环境 ID |
| `miniprogram/config.js` | `schoolEmailDomain` | `school.example` |

[腾讯云开发环境说明](https://docs.cloudbase.net/quick-start/create-env)

### 2.2 创建数据库集合

在同一云环境的数据库页面创建集合。只验证首次登录时，先建下面第一组即可。

| 功能 | 集合 | 初始数据 |
| --- | --- | --- |
| 登录和会话 | `admins`、`verify_codes`、`admin_sessions` | 在 `admins` 插入一条超级管理员记录。验证码和会话由云函数写入 |
| 活动与签到 | `activities`、`approve_queue`、`checkin_logs` | 活动可从发布页创建。审批需要已有的测试签到提交 |
| 用户与发奖 | `users`、`points_history`、`operation_logs` | 先用配套用户端注册测试用户。奖励流水与操作记录由云函数写入 |
| 徽章管理 | `warehouse` | 可从「仓库 → 徽章锻造」创建自定义徽章 |
| 可选的用户端排行 | `ladder_cache` | 按需由定时函数生成 |

在独立 Admin 测试环境中，将数据库集合设为仅管理端可读写。若两端共享环境，还需按各自的数据访问方式设置权限，尤其要保护 `admins`、`verify_codes`、`admin_sessions` 和用户数据。活动海报与徽章图片从小程序上传，部署时需配置 `activities/`、`badges/custom/` 的写入权限及相应读取权限。

### 2.3 部署云函数并填入环境变量

在开发者工具中，将 `cloudfunctions/` 关联到步骤 2.1 的环境。右键需要的函数文件夹，选择「上传并部署：云端安装依赖」。以下名称与仓库目录名相同。部署登录组后，就可以先完成第 3 节。

| 分组 | 函数 |
| --- | --- |
| 登录 | `sendAdminCode`、`adminLogin`、`getAdminLaunchData` |
| 发布与活动管理 | `publishActivity`、`manageActivities` |
| 审批 | `getApproveQueue`、`approveCheckin` |
| 用户与奖励 | `manageUsers`、`assignReward` |
| 扫码核销 | `cryptoStarCode`、`scanRedeem` |
| 徽章 | `getWarehouse`、`createBadge`、`archiveBadge` |
| 管理员授权 | `manageAdmin` |
| 验证码清理 | `cleanVerifyCodes`，按需启用目录中的定时触发器 |

在云开发控制台找到对应函数，打开配置并设置环境变量。有环境变量的函数，保存后检查配置是否已生效，再从小程序验证。

| 函数 | 变量 | 值 |
| --- | --- | --- |
| `sendAdminCode` | `SMTP_HOST` | 邮箱服务商提供的 SMTP 主机名 |
| `sendAdminCode` | `SMTP_USER` | 发件人的完整邮箱 |
| `sendAdminCode` | `SMTP_PASS` | 服务商提供的 SMTP 授权码或密码 |
| `sendAdminCode` | `SMTP_PORT` | 默认 `465`。使用 `587` 时采用 STARTTLS |
| `manageAdmin` | `SCHOOL_EMAIL_DOMAIN` | 与前端 `schoolEmailDomain` 相同 |
| `cryptoStarCode` | `STAR_CODE_SECRET` | 独立生成的随机密钥。用户端生成的星码须能用相同配置解码 |

`cloudfunctions/_shared/` 存放维护用的共享源文件。部署各函数时使用其目录内随附的依赖和辅助文件。修改共享授权、审批和徽章逻辑后，运行 `npm run sync-cloud-helpers` 再部署受影响的函数。[腾讯云函数部署说明](https://docs.cloudbase.net/cloud-function/quick-start)

**接入配套用户端。** 管理端和用户端应共享业务数据所在的云环境，或完成跨环境授权。`sendVerifyEmail` 和 `confirmVerify` 支持用户邮箱登录，两者都要配置 `SCHOOL_EMAIL_DOMAIN`，前者还需要 SMTP 参数。`submitCheckinFromUser` 接收用户端的签到提交。定时任务的触发规则随相应目录保存，按业务需要启用。

## 3. 首次登录与权限

1. 在 `admins` 集合添加以下文档，把示例邮箱替换为能收信的管理员邮箱。文档 ID 由数据库生成。相同邮箱只保留一条授权记录。

   ~~~json
   {
     "email": "admin@example.com",
     "name": "测试超级管理员",
     "role": "super",
     "isActive": true,
     "authVersion": 0
   }
   ~~~

2. 回到小程序，输入该邮箱，点「获取口令」。邮件口令为 6 位数字，有效期为 10 分钟。同一邮箱需间隔 60 秒再请求。
3. 输入收到的口令，点「授权登录」。超级管理员进入审批页，活动管理员进入用户页的扫码核销入口。登录会话有效期为 8 小时。
4. 要添加活动管理员，先让该学号在配套用户端注册，再进入「管理」填写姓名和学号，点「授权成为管理员」。撤权后，该账号原来的会话会失效。

| 角色 | 界面入口 |
| --- | --- |
| `super` | 审批、用户、发布、仓库、管理 |
| `activity` | 用户页的扫码核销 |

## 4. 业务操作

### 发布活动与审批

- 在「发布」填写名称、起止日期和地点，可选海报、分类、星辰奖励和自定义徽章。先在独立测试环境创建一条活动，随后通过同页的活动管理查看记录。
- 从配套用户端提交一次测试签到，回到「审批」找到对应活动和提交记录，核对名单后再确认审核。

### 徽章与扫码核销

- 在「仓库 → 徽章锻造」选择方形图片，填写名称、稀有度和格言。建议图片至少为 250 × 250 像素。
- 在「徽章仓库」切换「可发放」和「已归档」。批量发放时可选择未归档的自定义徽章。系统徽章由系统规则发放。
- 在「用户」进入扫码核销，扫描配套用户端生成的星码，核对学号和扣除数量，再提交核销。可在有测试用户和已配置密钥的环境验证。

### Excel 批量发奖

1. 在「用户」打开 Excel 导入。支持 `.xlsx`、`.xls`、`.csv`，单文件最大 5 MB，最多 1,000 个有效学号。
2. 表头推荐填写 `学号`。学号需为 6–12 位数字，含前导零时将单元格设为文本。下面是可用于本地预览的虚构 CSV 内容。

   ~~~csv
   学号
   000001
   000002
   ~~~

3. 选工作表和学号列，核对有效、重复和错误行。解析在小程序内完成，云函数接收核对后的学号及发奖参数。
4. 选择星辰或自定义徽章，填写发放原因，再确认发放。若处理中断，在原入口继续处理或重试未完成项。先查看本批次结果，再决定是否新建另一批。

## 5. 验证和排错

| 场景 | 预期结果或排查 |
| --- | --- |
| 清洁克隆 | `npm run setup` 拉取并校验表格依赖，`npm test` 通过 |
| 编译无法找到表格解析器 | 在含 `package.json` 的根目录重新运行 `npm run setup` |
| 云开发按钮不可用或提示非法环境 | 检查 AppID 是否正式、是否有权限，以及前端环境 ID 与云控制台是否一致 |
| 找不到云函数 | 检查当前环境是否存在同名函数，并确认部署安装依赖完成 |
| 提示邮箱非管理员 | 检查 `admins` 中邮箱是否唯一，账号是否启用，以及当前是否连接了正确的环境 |
| 验证码未送达 | 查看 `sendAdminCode` 日志、SMTP 授权和端口、邮箱垃圾箱。发件调用失败后等待冷却时间再试 |
| 云数据库要求索引 | 查看对应函数的日志，按报错提示添加索引，再复测列表和分页 |
| 无法任命活动管理员 | 检查前后端学校邮箱域是否一致，以及 `users` 中是否只存在一条对应学号的注册记录 |
| 扫码无法解析 | 检查 `STAR_CODE_SECRET`、配套用户端的星码生成配置和当前云环境 |

测试命令覆盖授权、批量重试、表格解析和页面状态。数据库权限、邮件送达、真机扫码和共享环境仍需在部署方的测试环境验证。

## 项目结构

~~~text
miniprogram/            小程序页面、配置与公共组件
miniprogram/subpkg/     Excel 发奖分包
cloudfunctions/         云函数和共享源文件
docs/images/            微信开发者工具截图
scripts/                依赖准备、本地测试和辅助文件同步
tools/legacy-migration/ 旧版数据库字段迁移源码
~~~

历史字段迁移代码单独放在 `tools/legacy-migration/`，只适用于有旧字段的数据库。新环境可直接按上面的集合说明部署。处理旧数据前先备份，在独立环境通过运维渠道验证 `dryRun` 的结果。

源码采用 [MIT 许可证](LICENSE)。本地安装的 [SheetJS Community Edition](https://docs.sheetjs.com/docs/getting-started/installation/standalone/) 采用 [Apache-2.0](miniprogram/subpkg/rewards/lib/LICENSE.sheetjs)。
