<div align="center">

<img src="web/icon.svg" width="72" alt="RoomCanvas">

# RoomCanvas

**扫描你的房间，在浏览器里按真实尺寸重新布置。**

[![License](https://img.shields.io/badge/license-Apache--2.0-2f6b4f)](LICENSE) [![Three.js](https://img.shields.io/badge/Three.js-r180-1f2937)](https://threejs.org/) [![Python](https://img.shields.io/badge/Python-3-3776ab)](https://www.python.org/) [![Node.js](https://img.shields.io/badge/Node.js-22.12%2B-5fa04e)](https://nodejs.org/) [![Platform](https://img.shields.io/badge/platform-Web%20%7C%20Android-6b7280)](#快速开始)

[演示视频](https://innovationasuna.github.io/videos/roomcanvas-demo.mp4) · [快速开始](#快速开始) · [功能](#功能) · [截图](#截图) · [实测数据](#实测数据) · [怎么用](#怎么用) · [工作原理](#工作原理) · [开发](#开发与测试) · [路线图](#路线图) · [文档](#文档)

</div>

<a href="https://innovationasuna.github.io/videos/roomcanvas-demo.mp4"><img src="docs/images/demo-2026-12-25/poster.jpg" width="100%" alt="RoomCanvas 演示视频封面，点击播放"></a>

**[▶ 观看 90 秒演示](https://innovationasuna.github.io/videos/roomcanvas-demo.mp4)**　从手机扫描、房间重建、拍照添物，到用手势摆放，再拿着手机走进房间。

- **按实测尺寸摆放。** 用带 LiDAR 的 iPhone 扫描房间，在带纹理的模型里挪动桌椅，检查是否碰撞、能否放稳。
- **先试三个示例房间。** 网页无需构建；用 Python 3 启动本机服务，模型下载好就能开始布置。
- **拍照添物。** 给新物品拍照，量一条边，按真实大小放进房间看效果。
- **用双手调整。** 摄像头在本机识别手势，一只手转动视角，另一只手摆放物品。
- **把布置带到手机。** 扫码就能走进摆好的房间。在电脑上还能回看扫描如何一步步变成房间模型。

## 功能

Windows 用户可下载一个 ZIP 体验教室和 QQ 企鹅。完整解压后双击 `RoomCanvas-Showcase.exe`，即可离线回看重建、标定企鹅并把它放进教室。[下载 Windows x64 完整包](https://github.com/innovationasuna/RoomCanvas/releases/latest/download/RoomCanvas-Showcase-win-x64.zip) · [Showcase 使用说明](showcase/README.md)

**想用最新改动？** Windows 完整包只包含发布时的功能，不会随 `main` 分支自动更新。要在下次发布前用上新版手势等改动，请[复用发布包里的案例，自行重新打包](showcase/README.md#重新打包-windows-版)。

<table>
<tr><td width="50%" valign="top">

**整屋扫描重建**

从完整扫描包恢复房间结构、纹理与独立物品。重建时点“实时查看”看进度。遇到可恢复的错误，在任务列表点“重试”。若输入有误，修正后重新提交。完成后点“查看过程”，回看点云、物品与整屋模型的成形过程。

</td><td width="50%" valign="top">

**浏览器布置**

在物品库按“房间中／已收纳”筛选，按名称搜索，再从缩略图选桌椅。摆放时会检查碰撞和支撑。可以撤销、收起全部物品或恢复原始布置。房间选择页可管理本地缓存，也可以从回收站恢复房间。

</td></tr>
<tr><td valign="top">

**拍照添加物品**

一张照片即可开始。iPhone 的 HEIC 照片会在本机转换。确认抠图范围后生成模型，按 X、Y 或 Z 轴填入实测边长。模型有缺面时，按橙色箭头指的方向补拍。

</td><td valign="top">

**时段光照与室内灯**

在普通光照和早晨、中午、下午、夜间比较同一份布置。有顶灯的房间可开关灯光、调整照射角度。还可切换到物理光照作对照。地面网格大格为 1 米，小格为 25 厘米。

</td></tr>
<tr><td valign="top">

**摄像头手势**

左手选移动、抬高、缩放或旋转，右手捏住物品调整。右手在空处捏合 0.5 秒后拖动可环绕视角，双手捏合可缩放。松手后还能预览，右手拇指向上确认，向下取消。识别已内置在编辑器中。

</td><td valign="top">

**手机扫码与 Android 漫游**

在电脑上点“在手机中打开”，生成二维码。同一 Wi-Fi 下，手机扫码即可在浏览器里查看或漫游。Android 用户也能将布置导入 App，离线重开。手机支持华为 AR Engine 时，拿着手机走动、转身，视角也会跟着变。

</td></tr>
</table>

## 截图

<table>
<tr><td colspan="2"><img src="docs/images/activity-classroom-2026-11-23/overview.png" alt="Activity Classroom 总览：长桌与 20 把椅子、窗边软凳、书柜与照片墙"><br><b>总览</b> · 近侧的墙自动隐藏，整间教室一眼看全。</td></tr>
<tr><td width="50%"><img src="docs/images/activity-classroom-2026-11-23/placement.png" alt="选中长桌，右侧显示尺寸和摆放控件"><br><b>摆放</b> · 移动长桌时，桌上的物品一起移动。</td>
<td width="50%"><img src="docs/images/activity-classroom-2026-11-23/experience.png" alt="体验模式下打开房门与柜门"><br><b>体验</b> · 点门和柜门试开合，再走进房间看动线。</td></tr>
<tr><td><img src="docs/images/activity-classroom-2026-11-23/night-lighting.png" alt="夜间顶灯照亮长桌和书柜"><br><b>夜间</b> · 在环境面板切换时段，看灯光和阴影。</td>
<td><img src="docs/images/activity-classroom-2026-11-23/add-object.png" alt="添加物品的名称输入框和照片选择区"><br><b>添加物品</b> · 从物品库选择照片，生成模型后确认尺寸。</td></tr></table>

更多场景截图见 [Activity Classroom](docs/images/activity-classroom-2026-11-23/)。

## 实测数据

Activity Classroom 从扫描到成品的记录：

| 项目 | 结果 |
| --- | --- |
| 输入 | 一个扫描包（184 帧，含照片、深度图和相机位姿），另加 32 张近景照片 |
| 重建耗时 | 约 10 小时，含首版发布后根据反馈做的五轮修订 |
| 物品 | 共 162 件，可移动的分成 86 组。24 件小物根据照片单独重建，书柜里的 295 本书也是逐本建模 |
| 开合部件 | 22 处：10 扇柜门、8 扇窗、2 扇门、2 片纸箱翻盖 |
| 模型大小 | `Room.glb` 约 264 MB |

手机端在华为 P40 Pro 上沿固定路线做过对比。关闭实时阴影后，P99 帧时间缩短约 16.64 ms，进程内存减少约 129 MB，平均帧率只提高约 0.34 fps。收益主要在减少卡顿和内存占用，所以 App 默认关闭实时阴影，保留环境光遮蔽。

<a id="1-启动"></a>

## 快速开始

### A. 在本机试玩三个示例房间

在 macOS 或 Linux 上准备 Git 和 Python 3.8 或更高版本。Windows 用户可在 WSL 的 Linux 环境中运行。

```bash
git clone https://github.com/innovationasuna/RoomCanvas.git
cd RoomCanvas
python3 web/scripts/serve.py
```

打开 <http://127.0.0.1:7880/web/>，选卧室、办公室或 Activity Classroom。

三个房间的模型随 [sample-rooms Release](https://github.com/innovationasuna/RoomCanvas/releases/tag/sample-rooms) 分发，共约 369.4 MB。已用 `gh auth login` 登录 GitHub CLI 或设置了 `GH_TOKEN` 时，启动后会在后台下载缺少的模型，完成后刷新页面。没有登录时，终端会列出每个模型的下载链接和存放位置，手动下载即可。以办公室为例：

```bash
curl -L -o samples/office/Room.glb https://github.com/innovationasuna/RoomCanvas/releases/download/sample-rooms/office-Room.glb
```

[模型获取说明](web/README.md#示例房间的模型)

不想在启动时下载模型，改用：

```bash
python3 web/scripts/serve.py --no-download
```

打开卧室或办公室时，再从 GitHub 按需下载这一个模型，同样需要登录 GitHub CLI 或设置 `GH_TOKEN`。Activity Classroom 需先运行 `python3 scripts/fetch_samples.py activity-classroom`，或按方式 B 连接服务器。

### B. 连接已有 GPU 服务器

在本机仓库根目录运行以下命令，把 `gpu-host` 换成自己的 SSH 主机名。服务器需已启动项目网关和两项重建服务。浏览器地址与方式 A 相同。

```bash
python3 web/scripts/serve.py --ssh gpu-host
```

默认会在后台下载缺少的示例模型，并缓存已完成的房间和回放。不想预下载这两类文件，改用：

```bash
python3 web/scripts/serve.py --ssh gpu-host --no-download
```

打开示例时，仍可从本机缓存或已连接的房间服务按需获取模型。

- **重建自己的房间。** 在房间选择页点“重建房间”，上传 LiteReality Scanner 的完整扫描包（ZIP、TAR、TAR.GZ 或 TGZ）。完成后新房间出现在列表里。[网页重建步骤](docs/ROOM_RECONSTRUCTION.md#从网页重建房间)
- **添加新物品。** 在物品库点“添加物品”，填写物品名称，选择照片并上传，确认抠图后生成模型，最后填一条实测边长。关闭对话框或刷新后，服务器仍会继续重建。[物品重建与补拍](docs/OBJECT_RECONSTRUCTION.md#在编辑器中使用)

### C. 自行部署或构建模块

**部署重建服务。** 在配有 NVIDIA GPU 和可用驱动的 Debian/Ubuntu x86_64 服务器上克隆仓库。安装脚本需要 `dpkg-query` 和 `apt-get`，仅在需要安装缺少的系统包时使用 sudo 或 root。准备好依赖后，从仓库根目录安装和启动。[房间安装说明](docs/ROOM_RECONSTRUCTION.md#安装) · [物品部署说明](docs/OBJECT_RECONSTRUCTION.md#部署)

```bash
sh scripts/setup_server.sh
# 填写环境与数据目录下 .env 中的 OPENAI_API_KEY，并登录 Codex CLI
bash scripts/start_server.sh
```

环境与数据目录默认是仓库根目录，可用 `ROOMCANVAS_HOME` 指定。服务启动后按方式 B 连接。[服务凭证](web/README.md#共享服务器的服务凭证) · [服务器部署与运维](docs/SERVER_DEPLOYMENT.md)

**构建 Android App。** 使用 JDK 21、Android SDK 35。Java/Kotlin 源码目标为 17。从仓库根目录进入 `android-app/`，再运行 `./gradlew :app:assembleDebug`。[安装、导入与模拟器](android-app/README.md)

**调试手势识别。** 使用 Node.js 22.12 或更高版本，并保持方式 A 或 B 的编辑器服务运行。在仓库根目录运行 `sh scripts/gesture.sh install`，再运行 `sh scripts/gesture.sh dev`，打开[手势调试页](http://127.0.0.1:8800/roomcanvas.html)。

## 怎么用

进入房间时先看到原始布置。点击房间名，选“继续上次布置”可恢复当前浏览器保存的布局，也可从同一菜单导入或导出布局 JSON。两种存档都只保存房间原有物品已确认的布置。刷新后，要放回用照片重建的物品，请在物品库点“从已生成的模型添加”，重新摆放。

### 鼠标和键盘

| 操作 | 效果 |
| --- | --- |
| 中键或 Shift＋左键拖动空白处或未选中的物品 / 右键拖动 / 滚轮 | 平移 / 旋转视角 / 缩放。仅左键拖动空白处时镜头保持不动 |
| 单击 / 双击物品 | 查看尺寸、偏移和角度 / 聚焦物品 |
| 拖动已选物品或属性面板控件 | 摇杆移动、转盘旋转、拉杆升降，松手保留预览 |
| 方向键、PageUp / PageDown、R | 微调位置、升降、在摆放时旋转 |
| Enter / Esc | 确认放置并落下 / 取消本次摆放 |
| Ctrl＋Z / ⌘＋Z；加 Shift | 撤销 / 重做 |
| / | 打开物品库并搜索 |
| “体验” / “布置” | 指向门窗查看提示，点击开合；回到布置时关闭 |
| “设置”中选“完整”，打开“环境” | 将近侧墙和遮挡视线的高家具设为实心、半透明或隐藏 |
| 右下角“整体” / “俯视” | 切换视角 |

### 室内漫游

在“体验”中点“走进房间”。向墙或家具走时，碰撞检测会挡住移动。

| 操作 | 效果 |
| --- | --- |
| 中键、Shift＋左键拖动，或触屏拖动 | 左右、上下转头 |
| WASD 或方向键，按住 Shift | 走动、快走 |
| Q / E | 升高 / 降低视线，离地范围 0.5–2.2 米 |
| 点门、柜门、抽屉或窗 | 开合对应部件 |
| Esc | 退出漫游，回到进入前的模式 |

### 手势

点击编辑器左侧“手势” → “开启手势与摄像头”，允许使用摄像头。收起面板仍会识别，要停止请点“关闭手势与摄像头”。

| 动作 | 效果 |
| --- | --- |
| 左手比 1 / 2 / 3 / 4 | 切换移动 / 抬高 / 场景缩放 / 旋转 |
| 右手在空处捏合 0.5 秒后拖动 | 环绕视角 |
| 右手捏住物品或物品库卡片并拖动 | 移动、抬高或旋转；松手后保留预览 |
| 右手拇指向上，保持约 1 秒 | 确认放置，也可点放置按钮或按 Enter |
| 右手四指收拢、拇指向下，保持约 1 秒 | 取消当前预览，物品回到调整前的位置或物品库 |
| 缩放模式下双手捏合并拉开 / 靠近 | 放大 / 缩小场景 |

指向按钮再捏合即可点击。先捏左侧物品库按钮，再从中拖出卡片。手跟丢时动作冻结，重新识别后先松手再抓取。[手势操作指南](gesture/docs/roomcanvas-integration.md)

要直达指定房间，可在编辑器地址后加 `?room=<id>`，如[直接打开办公室](http://127.0.0.1:7880/web/editor/?room=office)。[房间列表](web/rooms.json) · [光照对比等网址参数](web/README.md#网址参数)

## 工作原理

![系统架构：扫描包和手势事件进入网页编辑器；编辑器经本机代理连接 GPU 服务器上的房间与物品重建服务，并向 Android 漫游端输出 GLB 快照](docs/images/architecture-2026-12-25/overview.png)

本机代理把扫描包和物品照片转发到 GPU 服务器，服务器重建出带真实尺寸的模型。网页编辑器负责布置、碰撞检查和手势操作。布置确认后导出 GLB 快照，手机可在浏览器中打开，也可导入 Android App。重建过程另存为一条时间线，完成后随时回放。

| 模块 | 负责什么 |
| --- | --- |
| [房间重建](room-reconstruction/) | GPT-6 Astra 审图、建模与摆放，按件选择舍弃、程序化建模或 TRELLIS.2 重建；为门、抽屉、盖子等装配滑轨或合页 |
| [物品重建](object-reconstruction/) | 通过 Starlette API 将照片抠图、多视角重建后的模型按实测尺寸标定 |
| [网页](web/) | 房间选择、布置、回放、本机代理与房间重建 API |
| [手势](gesture/) · [Android](android-app/) | 手势运行时打包进编辑器。Android 用 SceneView / Filament 渲染，按方向键移动、滑屏转向。在支持华为 AR Engine 的手机上，走动和转身也会带动视角 |
| [示例数据](samples/) | 同格式的房间目录都可打开：`Room.glb` 保存模型，`room_objects.json` 标记结构、可移动组和开合部件。[模型清单](samples/models.json) |

### 各模块的做法

点开任意一项，查看流程图和关键做法。

<details>
<summary><b>房间扫描</b> · 把照片、深度图和相机位姿对齐成一个扫描包</summary>
<br>

![房间扫描流程：采集彩色图像、深度图与相机位姿，经多视角对齐和 RoomPlan 识别布局，导出扫描包](docs/images/architecture-2026-12-25/room-scan.png)

- 扫描使用第三方 App LiteReality Scanner，需要带 LiDAR 的 iPhone。扫描包里有逐帧彩色图像、深度图、相机参数，以及 RoomPlan 识别的房间结构 `room.usdz`。
- 每帧深度图先反投影成三维点，再按相机位姿变换到同一坐标系。从侧面拍摄时被椅背挡住的桌腿，可以由另一端的画面补上。
- RoomPlan 给出墙、门窗和大件家具的位置与尺寸，照片补充外观细节，两者一起用于房间重建。

</details>

<details>
<summary><b>房间重建</b> · 经过五个阶段，把扫描包变成可编辑的房间</summary>
<br>

![房间重建流程：扫描包经校验与排队后，依次整理输入、逐件建模、组装初版、细化与检查、烘焙与发布，再交给网页编辑器和进度页](docs/images/architecture-2026-12-25/room-reconstruction.png)

- **逐件选择方法。** 长桌这类规则家具由 GPT-6 Astra 按实测尺寸编写 Blender 脚本生成。软包椅这类曲面家具用 TRELLIS.2 从参考图重建，同款椅子共用网格，各自保留尺寸和位置。
- **对照照片检查。** 从原来的拍摄位置渲染房间，与照片比对缺漏、尺寸和材质。没有通过时按报告修复一次，修复版若构建失败，就退回送检的版本。
- **让静态模型能开合。** 先确定切割范围和转轴或滑轨，再在 Blender 中切开门板、抽屉和盖子，并比对开合两种状态。编辑器在世界坐标中计算转动，柜子各方向缩放比例不同时，柜门也不会变形。放在活动部件上的物品会一起移动。
- **重试时复用结果。** 每个阶段都记录输入指纹和产物，没有变化的部分不再重算。

</details>

<details>
<summary><b>物品重建</b> · 用几张照片和一条实测边长，得到真实大小的模型</summary>
<br>

![物品重建流程：照片抠图后估计深度并生成多视角模型，烘焙贴图并发布，再标定尺寸、推荐补拍方向](docs/images/architecture-2026-12-25/object-reconstruction.png)

- BiRefNet 抠出前景，Depth Anything 3 估计深度和相机参数，MV-SAM3D 融合各张照片，生成网格和 3D Gaussian。没有拍到的部分由模型推测补全。
- 网格形状保持不变，再用 Gaussian 在多个视角渲染的颜色烘焙 2048 × 2048 贴图。填入一条实测边长后，整件物品按同一比例缩放。
- COVER 负责推荐补拍方向。它把观察方向分成 128 个区间，统计模型各处已经从哪些方向拍到，再给物品四周最多 72 个机位打分，用橙色箭头指出覆盖最少的方向。

</details>

<details>
<summary><b>手势识别</b> · 把摄像头画面变成抓取、移动和确认</summary>
<br>

![手势识别流程：浏览器摄像头画面经 MediaPipe 提取关键点，判定手型后处理时效与冲突，再由网页编辑器执行操作](docs/images/architecture-2026-12-25/gesture.png)

- MediaPipe 在后台线程识别双手，每只手 21 个关键点。每次只处理一帧，忙时跳过新画面，超过 250 毫秒的结果直接丢弃，避免延迟越积越多。
- 捏合程度按拇指与食指指尖的距离除以手掌大小计算，手离镜头远近不影响判断。比值低于 0.25 并保持 100 毫秒算抓住，回到 0.30 以上并保持 40 毫秒算松开。
- One Euro Filter 随手的速度调整平滑程度，慢移时压住抖动，快移时紧跟手。开始松手时立即锁定指针，手指张开不会带偏物品。

</details>

<details>
<summary><b>Android 漫游</b> · 触屏和手机位姿一起控制视角</summary>
<br>

![Android 漫游流程：导入房间后，触摸输入、AR 位姿和设备运动汇入虚拟相机控制器，由 SceneView 与 Filament 渲染](docs/images/architecture-2026-12-25/android-walkthrough.png)

- 每帧视角由按键位移、滑屏角度和 AR 位姿合成，位置限制在房间范围内。
- 手机静止时，AR 位姿也会缓慢漂移。App 用加速度计和陀螺仪分别确认手机确实在移动或转动，才把位姿变化用于视角。折算速度超过 3 m/s 或 240°/s 的跳变直接丢弃。
- 追踪中断时视角停在原处，触屏操作照常可用。恢复后以当前视角为新基准继续。
- 真机走动时的位移精度尚未测量。

</details>

## 开发与测试

从仓库根目录运行，网页检查使用 Node.js 24 和 Python 3：

```bash
node --test 'web/editor/tests/*.mjs' 'web/scripts/test_*.mjs' 'web/mobile/tests/*.mjs'
python3 -m unittest discover -s web/scripts
python3 scripts/fetch_samples.py
node web/scripts/check_room.mjs --scene-dir samples/office
```

CI 扫描提交历史中的密钥，并检查房间重建、网页、物品 API 和手势。各模块命令见[参与开发](CONTRIBUTING.md)。

## 路线图

**已支持**　整屋扫描重建、网页排队与回放、物品收纳和恢复、按真实尺寸摆放、开合部件、拍照添物与补拍、双手手势、时段光照，以及网页和 Android 第一人称漫游。

**后续计划**

- 从商品链接获取多视角照片和尺寸，用于重建物品。
- 继续降低房间重建成本。
- 支持从手机 App 直接扫描房间。

## 文档

| 我想…… | 从这里开始 |
| --- | --- |
| 使用编辑器或在手机上看房间 | [网页操作](web/README.md) · [手机扫码与导入](docs/MOBILE_HANDOFF.md) · [Android App](android-app/README.md) |
| 部署与运行重建服务 | [房间命令行重建](docs/ROOM_RECONSTRUCTION.md#运行) · [物品重建](docs/OBJECT_RECONSTRUCTION.md) |
| 参与开发、查找验证记录 | [贡献指南](CONTRIBUTING.md) · [配置与维护契约](docs/architecture/contracts.md) · [文档总索引](docs/README.md) |

## 数据与隐私

卧室（`room3`）和 Activity Classroom 的模型及缩略图来自实拍，仅供体验和复现本项目，请勿转载或用于其他用途。

原始扫描、照片和含相机轨迹的 `room_layout.json` 不提交到 Git。默认部署会将上传的扫描解包到仓库根目录下的 `runs/web-room-jobs/<任务 ID>/capture/`。设置 `ROOMCANVAS_HOME` 可更改运行目录。`/runs/` 已列入 `.gitignore`。

编辑器内置手势只在本机浏览器处理摄像头画面。独立手势演示默认也在本机识别。选择远程模式并点击“开启摄像头并发送画面”后，才会将 JPEG 帧发送到指定的局域网后端。

## 致谢

[LiteReality-Agent](https://github.com/LiteReality/LiteReality-Agent) · [MV-SAM3D](https://github.com/devinli123/MV-SAM3D) · [SAM 3D Objects](https://github.com/facebookresearch/sam-3d-objects) · [Depth Anything 3](https://github.com/ByteDance-Seed/Depth-Anything-3) · [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) · [NBV-Gym](https://github.com/chengine/nbv_gym) · [TRELLIS.2](https://github.com/microsoft/TRELLIS.2) · [MediaPipe](https://github.com/google-ai-edge/mediapipe) · [Three.js](https://github.com/mrdoob/three.js) · [SceneView](https://github.com/SceneView/sceneview-android)

## 许可

[Apache License 2.0](LICENSE)
