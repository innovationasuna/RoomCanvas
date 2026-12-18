# RoomCanvas Showcase

## 体验展示

**已下载的 EXE 不会自动更新。** 只体验已发布的功能，直接解压运行即可。要使用 `main` 上尚未发布的改动，请[自行重新打包 Windows 版](#重新打包-windows-版)。例如，`showcase-v0.2.0` 未包含 [#176](https://github.com/innovationasuna/RoomCanvas/pull/176) 对手势重复确认和物品落点的修复。

解压整个发布目录，双击 `RoomCanvas-Showcase.exe`。保持启动窗口打开，在自动打开的浏览器里选择「模拟重建」。如果系统未自动打开浏览器，复制启动窗口显示的本机网址。使用支持 WebGL 2 的现代浏览器，开启硬件加速。Windows 体验者只需可执行文件及其旁边的 `_internal/`、`web/` 和 `data/`。

- 选择房间可查看扫描现场照片、播放带真实点云与中间模型的重建记录，再点击进入编辑器。拖动时间轴或切换倍速可定位到想看的阶段。
- 在「模拟重建」选择 QQ 企鹅，点击「开始回放」可观看从多视角照片到模型的全过程。也可直接点「生成物品模型」看成形动画。带照片颜色的前景点先向模型表面收拢，蓝色线框和淡蓝填充从底部向上扫过，后方逐步显出贴图。支持暂停以及 1×、2×、4× 播放。
- 到达「尺寸标定」后，点「重播成形动画」只重看粒子和模型，点「重新播放全过程」则回到第一张照片。重播会保留已填写的标定值。选定一条边并输入实测米数，即可将模型导入房间。从编辑器进入此流程可以返回当前房间继续摆放。
- 布置和漫游沿用原有编辑器。导入后可移动、旋转并确认放置，摄像头手势需要浏览器的摄像头许可。布局保存于浏览器对该本机网址的存储，可用编辑器中的布局 JSON 导入与导出功能保存其支持的布局字段。
- 关闭启动窗口或按 Ctrl+C 停止服务。启动器默认在 7920 至 7951 中选取端口，优先复用该发布目录上次使用的端口。同一目录的已运行实例会重新打开浏览器。手动指定端口可运行 `RoomCanvas-Showcase.exe --port 8050`。端口变化会改变浏览器存储所在的源。

**Windows x64 完整包**包含程序、Activity Classroom 教室与 QQ 企鹅。只需下载并解压这一份，就能从扫描回放一直体验到把企鹅放进教室。需要校验下载时，运行 `Get-FileHash .\RoomCanvas-Showcase-win-x64.zip -Algorithm SHA256`，与 Release 页面上的 SHA-256 比对。[下载完整 ZIP](https://github.com/innovationasuna/RoomCanvas/releases/latest/download/RoomCanvas-Showcase-win-x64.zip) · [查看最新 Release](https://github.com/innovationasuna/RoomCanvas/releases/latest)

教室回放沿用原来的时间轴、照片、点云和模型。RC3 将 11 个中间 GLB 与最终房间相同的数据复用，另存差异块。播放或拖动时间轴时，启动器按请求还原该阶段的原始 GLB 字节。浏览器首次解析大模型和准备图形资源仍需时间。

企鹅预填尺寸取自所选发布记录的标定文件。当前案例在 2026 年 11 月 22 日保存的高度为 1.2 米。可以根据自己的测量调整任一轴的长度，预览与导入都会沿用此次选择。

## 首次部署与快速连接

欢迎页的「真实重建」提供首次部署和快速连接两个入口。模拟重建使用包内案例，可离线运行。

| 当前环境 | 在「快速连接已有服务」中选择 |
| --- | --- |
| Linux 服务器已通过 `scripts/start_server.sh` 启动房间服务、物品服务和网关 | 选择「服务器上的重建网关（SSH）」，填 SSH 主机别名、服务器上的项目绝对路径和网关端口（默认 7870）。「验证并进入」会建立本次 SSH 专用网页会话，连接已有的网关。 |
| 服务器上已有可用的真实 RoomCanvas 网页服务 | 选择「服务器上已有的网页（SSH）」，填该网页在服务器回环地址上监听的端口（通常为 7880）。共享服务器推荐使用上一行的网关方式。 |
| 本机已有真实网页，例如通过 `serve.py --ssh` 建立的连接 | 选择「本机已有的网页」，填其回环端口（通常为 7880）。 |

SSH 模式使用系统 OpenSSH 和当前用户的 SSH Config。先用终端 `ssh 主机别名` 核对首次连接指纹，确认可使用密钥或 ssh-agent 非交互登录；自定义 SSH 端口和跳板机也在 SSH Config 中配置。连接器会实际读取真实首页、房间健康状态和受认证的物品目录。成功后进入同一个真实重建前端。可用浏览器返回连接管理页，刷新状态或断开连接。断开仅结束 Showcase 持有的会话，服务器上的重建后端可继续工作。

第一次配置服务器时选「首次部署」，填写同一组信息后检查环境。展开「待处理」步骤，在相应服务器终端运行页面给出的项目获取、安装或启动命令，再回到向导重新检查。依赖与模型检查读取代表性文件和可执行路径，服务检查验证实际响应；GPU 推理效果需用自己的数据验收。自定义安装根目录时，非交互 SSH 环境应能看到实际的 `ROOMCANVAS_HOME` 等设置。详细要求见[服务器部署指南](../docs/SERVER_DEPLOYMENT.md)。

连接成功会记录最近使用的配置，也可以提前保存、改名或删除。Windows 将非敏感连接信息存放在当前用户的 `%LOCALAPPDATA%\RoomCanvasShowcase\` 下，按安装目录区分。历史记录不会自动建立连接。服务凭证由已有服务或远端运行账号读取；Showcase 配置不接受密码、API Key 或私钥。

## 2026-12-10 交付记录

本轮停在 Windows x64 本地发布包验收。分支为 `feat/offline-showcase`，发布目录为 `dist/RoomCanvas-Showcase/`，连同运行库和资源约 2.20 GiB。真实案例保存在本机发布目录和忽略提交的 `runs/showcase-input/`。服务器仅用于读取已有结果。

| 已完成 | 验证结果 |
| --- | --- |
| 欢迎页与两个入口 | 从 EXE 在其他工作目录启动，浏览器进入欢迎页，可打开真实重建说明并进入模拟案例列表。重复启动复用已有服务。 |
| Activity Classroom | 发布包包含 3 张现场照片、400,000 个扫描点、560 条事件、12 个模型快照及 472 个回放媒体版本。本机 Edge 已显示扫描点云，跳至回放结尾显示发布模型，再进入含 86 件可布置物品的原编辑器。 |
| QQ 企鹅 | 采用 11 月 22 日的已发布运行，含 3 个输入视角、3 张透明蒙版、3 张由 DA3 数据着色的深度图，以及显示与碰撞 GLB。默认高度 1.2 米来自该运行保存的标定。本次没有重新测量实物。 |
| 房间内重建物品 | 在实际教室编辑器中打开企鹅，切换视角、蒙版和深度阶段，查看三维模型，改用 0.20 米标定，返回同一编辑会话并确认放置。随后成功进入漫游。 |
| 独立入口导入新房间 | 从正式 EXE 的物品入口选择 QQ 企鹅，将 Z 轴高度设为 0.20 米，新开教室并确认放置。编辑器中实例包围盒高度为 0.199999999 米，导入参数已从地址移除，全程外部 HTTP 请求和页面异常均为 0。截图在 `runs/showcase-standalone-shots/`。 |
| 离线和回归 | 正式 EXE 在应用进程 PATH 仅含 System32 时启动。Edge 拦截非回环 HTTP 请求，整条主线外部请求和未捕获页面异常均为 0。504 个案例资源地址的 HEAD 状态与长度均匹配。光照切换及合成摄像头输入下的本地手势识别器初始化通过。 |
| 自动化 | 网页 Node 套件 551 项通过，Showcase Python 套件 6 项通过。原网页 Python 套件在 WSL 中运行 256 项，跳过 1 项，其余通过。该套件依赖 POSIX 文件锁和符号链接。 |

本机验收截图位于 `runs/showcase-release-shots/`，包括欢迎页、扫描点云、回放结果、编辑器、深度对照、标定与实际放置。

物品成形回放的离线检查可在下文的 `check_offline.py` 命令后加 `--standalone --screenshots runs/showcase-formation-shots`。它从实际发布包启动，检查全过程结束后的两种重播、暂停、倍速、返回标定和最终放置，并保存粒子与线框过渡帧。当前企鹅案例使用三个视角中的 4,096 个彩色前景点。

### 本地分发包与案例来源

首次归档时已在本机另一个含中文和空格的目录解压，533 个文件与当时构建目录的 SHA-256 全部一致。解压出的 EXE 也通过了独立企鹅入口、尺寸标定和新房间放置验收。

| 内容 | 可核对的来源 | 当前记录的使用范围 |
| --- | --- | --- |
| 教室扫描照片、回放画面、点云与阶段模型 | 任务 `c84f2737519f4ea7a4860634c05b7499`，发布包 `data/manifest.json` 中的房间条目及其回放文件映射 | 已授权从项目服务器导出并制作本地展示包。对外分发还需确认场地、画面内可识别人员及墙面照片的适用范围。 |
| 企鹅照片、蒙版、深度图、模型与标定 | 物品运行 `20261122_QQ企鹅_web_171714_349893`，物品条目的 `sourceRun`、`stages` 及 `dimensions` | 同次本地展示授权覆盖这些导出文件。公开使用企鹅形象、标识与照片的授权范围仍待确认。 |
| 应用、前端组件、手势资源与冻结运行库 | 根目录 `LICENSE`、`licenses/`、`web/vendor/`、字体许可及 `web/vendor/vision/manifest.json` | 包内保留相应声明。媒体和案例的授权单独记录。 |

### 接下来的工作

1. 在第二台无开发环境的 Windows 电脑上解压并运行，检查其显卡和浏览器能否顺利完成房间回放、独立物品导入和漫游。用真人摄像头检查捏合、拖动和确认。
2. 如计划向外部受众提供案例，请记录场地与素材权利人确认的受众、用途和分发范围，再交付相应资源包。

## 开发者构建

### 重新打包 Windows 版

源码仓库不包含完整的教室和 QQ 企鹅案例。复用发布包里的 `data` 目录即可保留模型和回放，无需连接重建服务器或使用 GPU。

1. 在 Windows x64 上安装 64 位 Python 3.11，获取并解压[最新 main 源码](https://github.com/innovationasuna/RoomCanvas/archive/refs/heads/main.zip)，或使用已更新到 `main` 的本地仓库。
2. 将 [Windows 完整包](https://github.com/innovationasuna/RoomCanvas/releases/latest/download/RoomCanvas-Showcase-win-x64.zip) 解压到源码根目录下的 `runs/old-release/`，确认存在 `runs/old-release/data/manifest.json`。已有解压好的旧版时，也可直接将下方 `--data` 后的路径改为旧版的 `data` 目录。
3. 在源码根目录打开 PowerShell，依次运行以下命令。首次安装依赖需要联网。

```powershell
py -3.11 -m venv runs/showcase-build
.\runs\showcase-build\Scripts\python.exe -m pip install -r showcase/requirements-build.txt
.\runs\showcase-build\Scripts\python.exe showcase/build.py --data .\runs\old-release\data
```

确认构建摘要中教室的「回放」「编辑」和企鹅的「模型」「标定」均为 `True`。双击 `dist/RoomCanvas-Showcase/RoomCanvas-Showcase.exe` 启动新版。在其他电脑上运行时，请带上整个 `RoomCanvas-Showcase` 目录。

### 其他构建方式

已按下文导出案例到 `runs/showcase-input/` 时，可省略 `--data`。直接在新下载的源码中省略该参数，生成的包会缺少完整案例。

默认输出为 `dist/RoomCanvas-Showcase/`。已有输出目录会受到保护，再次构建可以用 `--output dist/RoomCanvas-Showcase-next`。如图像处理和冻结工具分别位于两个 Python 环境，使用持有 NumPy 和 Pillow 的解释器运行脚本，再指定 `--pyinstaller-python <含 PyInstaller 的 python.exe>`。其他平台请在目标系统和架构上使用 Python 3.11 或更新版本构建并验证。

发布 Windows 完整包时，先确认构建摘要中房间回放、编辑、企鹅模型和标定均可用。在此次构建的输出目录中运行下面的命令，将同一个 ZIP 上传到 Release，并把 SHA-256 写入发布说明。后续版本沿用附件名，仓库首页的下载链接会跟随 GitHub Latest。

```powershell
python -m zipfile -c ../RoomCanvas-Showcase-win-x64.zip RoomCanvas-Showcase.exe _internal web data licenses LICENSE README.md
Get-FileHash ../RoomCanvas-Showcase-win-x64.zip -Algorithm SHA256
```

按上面的 Windows 步骤准备好案例和构建环境后，也可以只预览前端和资源，跳过生成 EXE 的步骤。

```powershell
.\runs\showcase-build\Scripts\python.exe showcase/build.py --data runs/old-release/data --assets-only --output runs/showcase-preview
.\runs\showcase-build\Scripts\python.exe showcase/launcher.py --root runs/showcase-preview
```

可在装有 Playwright 的测试机上从实际发行物验证离线流程，普通体验者直接使用浏览器即可。下面的验收命令使用本机 Edge，并增加手势资源检查。

```powershell
python -m pip install playwright
python showcase/check_offline.py dist/RoomCanvas-Showcase/RoomCanvas-Showcase.exe --browser "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --gestures
```

真实入口的浏览器验收使用测试专用的用户配置目录。以下命令验证保存、重启、认证失败、恢复、进入页面和断开连接。要同时验证已授权的实际服务器，可追加 `--ssh <SSH别名> --project <服务器项目绝对路径> --gateway-port 7870`，测试只打开真实页面。

```powershell
python showcase/check_real.py dist/RoomCanvas-Showcase/RoomCanvas-Showcase.exe --browser "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
```

### 准备已完成的案例

`showcase/collect.py` 可通过本机已获授权的 SSH 别名读取一个已完成的房间回放和一个已发布的物品。服务器应使用项目既有的本机网关与服务凭证。服务凭证留在服务器进程中。先核实任务和照片的归属，以及所选文件的本次展示许可。下面的参数表示你获准读取的案例位置。

```powershell
python showcase/collect.py --host <SSH别名> --checkout <服务器项目目录> --job <32位房间任务号> --object-run <物品发布目录> --frames <房间扫描帧目录> --output runs/showcase-input
```

`--frames` 可省略。采集器通过现有回放接口保存时间线、三份 scaffold、记录所引用的可下载图片及对应版本、阶段模型。另取物品 run 中的输入视角、RGBA 蒙版、DA3 输出、真实发布 GLB、可用的碰撞代理和尺寸数据。导出成功后才会写入 `complete`。传输中断时应选用新的输出目录重试。构建器可通过 `--input <已完成的导出目录>` 切换来源。

默认构建配方在 `showcase/manifest.json`，对应仓库的 Activity Classroom 样例与 QQ 企鹅。编辑器从 `samples/<sample>/` 读取封面和节点清单。可用的本地 `Room.glb` 必须符合 `samples/models.json` 的 SHA-256；没有本地模型时，构建器也会从回放快照中识别同一发布模型。缺少整个案例导出时仍能制作带现有示例资料的包，页面会说明哪些操作可用。

新导出的完成标记记录房间任务号与物品 run 名称，构建时分别和配方的 `job`、`sourceRun` 匹配。如果使用其他案例，请先准备与其对应的节点清单，并调整配方或直接使用下述 `--data` 方式。

构建时会把单独展示的场景照片、物品照片和蒙版转换成最长边 1440 像素的展示图并去掉 EXIF。回放引用的版本化文件保留原字节、原时间线和版本键。模型和回放图片按 SHA-256 存在浅层目录，相同内容仅保留一份，也缩短了 Windows 解压后的文件路径。深度展示图使用该物品 DA3 输出的 `depth` 数组，所有有效视角统一按 2% 至 98% 分位着色。

成形动画的起点来自 DA3 保存的三维估计点。构建器用前景蒙版筛选各视角的点，按相机外参融合，取对应照片颜色，再把轻量点集写入尺寸文件的可选 `showcaseScan` 字段。原始 NPZ 留在开发机。点向网格移动以及线框和贴图扫入是演示动画，终点使用实际发布的 GLB。缺少匹配点图、照片或蒙版时，播放器从发布模型表面采样，画面会标明来源。

### 增减案例

已准备好的资源包可直接通过 `python showcase/build.py --data <含manifest.json的目录> --output <新目录>` 构建。该方式支持多个房间与多个物品。也可用 `python showcase/launcher.py --root <包含web和data的目录>` 在本机预览。

从原始导出构建时，配方中设置 `"replayStorage": "lossless"` 的教室会生成 `history.json` 和 `history.blocks`，与本次发布的 `Room.glb` 配套使用。构建器逐阶段校验还原后的 SHA-256。需要生成原来以独立 GLB 保存的回放包时，运行 `python showcase/build.py --input <原始导出目录> --full-replay-models --output <新目录>`。使用 `--data` 复制已整理的案例时会沿用源包格式。新版程序也可直接播放旧的独立 GLB 案例。

发布包 `data/manifest.json` 的 `rooms` 与 `objects` 列表决定页面内容和本机只读路由。可复制一份现有条目和资源作为起点。文件路径从 `data/` 开始，用正斜杠书写相对路径。案例 ID 使用字母、数字、下划线或连字符。修改后重新启动 Showcase。

| 条目 | 配置与文件 |
| --- | --- |
| 通用 | `id`、`name`、`description`，可选 `cover` 和 `photos`。封面和相册指向真实本地媒体。 |
| 房间编辑 | `directory` 目录中的 `Room.glb`、`room_objects.json` 必须来自同一发布版本。 |
| 房间回放 | `job` 为现有播放器使用的 32 位十六进制任务号。`replay` 指向含 `answer.json` 和 `scaffold/` 的已完成记录。`modelFiles` 和 `mediaFiles` 分别把模型相对名、图片相对名（含原始 `?v=` 查询串）指向 `data/` 下的物理文件。也支持原有 `files/` 目录以及 room_cache 的 .v-&lt;查询串SHA256&gt; 图片版本目录。 |
| 物品 | `model` 指向最终 GLB，`dimensions` 指向 ViewForge 的 `{base,calibration,capabilities}` JSON，可附 `collision` GLB。`base.bounds`、`base.transform`、`base.lengths` 决定显示方向和测量轴。 |
| 物品过程 | `stages` 按顺序写入 `title`、`description`、`view`、`media`。照片、蒙版、深度图的数组应按相同视角顺序排列。模型与标定阶段使用 `mesh` 和 `measure`。缺少中间文件的阶段可保留文字说明。 |

### 案例授权

请随完整目录交付根目录的 `LICENSE`、`licenses/`、`web/vendor/` 下各组件的许可、来源说明，以及 `web/assets/fonts/manrope-OFL.txt`。其中包括 Three.js 的 MIT 许可、MediaPipe 识别资源的来源、Manrope 字体的 SIL Open Font License，以及 Python 和 PyInstaller 运行时声明。仓库源码的 Apache-2.0 许可与真实场景照片、案例模型及商标的使用授权各有适用范围。本次私有案例用于已授权的本地展示包；另行对外发布前，应确认场景内个人信息、原始回放媒体与各案例的分发权限。
