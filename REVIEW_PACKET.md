# RoboGuard 1.0.0rc2 · 验证记录

下面的记录来自 2026-12-27 的本地版本验收。控制内核、Python 接口和离线实验台可独立使用。双关节仿真、历史实验和主机微基准分别统计。

## RC1 → RC2 变更摘要

| 审阅项 | 本次结果 |
| --- | --- |
| 归档数据 | 按机型、任务、工况匹配 88 对 Raw / V2。脚本生成两份 README 对照表和 Evidence 页数据，独立测试再从 352 行 CSV 复算。安全降级与任务通过继续分列。 |
| 实时实验台 | 越界与急停可同时显示。急停、未运动或使能时长差（对照侧减保护侧）大于 5 ms 时，载荷比显示琥珀色并说明原因。关闭故障注入时保持播放位置，舞台读数标明全程。 |
| WASM | `validation_error() const noexcept` 无堆分配。C++ 异常接口沿用原有报错，WASM 在构造前拒绝无效配置。关闭 C++ 异常处理和 RTTI 后重编，Binaryen 禁用异常处理校验通过，已移除路径替换补丁。 |
| 接入与预览 | 双列表单新增变化率、对称限位、控制周期和 HOCBF 开关。保留原六参 C++ 调用，新增完整重载和检查使能的控制拍。两份 README 均内嵌 2R 曲线。 |
| 工程与发布 | 修正 CMake PATH 参数，新增三平台 Python 矩阵和仅手动触发的 Pages 模板。统一大小写后缀，保留大写文件名。NumPy 只读视图改用具名参数。[本地 Pages 打包](docs/evidence/pages-local.json)的 19 个文件全部匹配，未运行远端操作。 |
| 标志与测试 | `HOCBF_ACTIVE` 仅在至少一轴 `hocbf_slack > 0` 时置位。每种构建 CTest 31 → 35（+4），pytest 57 → 58（+1）。新增用例覆盖校验一致性、零分配、重载兼容、屏障标志与大小写后缀。另有 8 个非法 WASM 配置、两套复制片段、8 组双语页面和路径扫描正反例测试。 |

| 交付文件 | RC1 字节 | RC2 字节 | 减少 |
| --- | ---: | ---: | ---: |
| WASM 二进制（从脚本解码） | 77,032 | 23,251 | 53,781（69.82%） |
| 单文件 HTML（含许可与全部交互） | 342,491 | 225,099 | 117,392（34.28%） |

[版本、体积、哈希与链接输入](docs/evidence/rc2.json)记录了对照依据。管线、求解器、看门狗、状态机、2R 动力学和历史 CSV 与 RC1 逐字节一致。去重后的 LLVM 通知保留了各组件专属条款。链接仍使用无异常的 libc++abi，已删除未用的 libunwind 通知。

**只读保护。** RC2 开工前，原仓库 Git 目录及索引的状态时间已晚于上轮复核，整树指纹相应不同。RC1 记录的 33 个关键文件哈希全部吻合。以本轮开工时独立记录的整树清单复核，新增、删除和修改均为 0。

## 先看这 30 秒

1. 双击 `media/RoboGuard.html` 或 `playground/index.html`。点右上角“中文”，再点“跳到最小余量”。默认场景里，两臂共享 32 N·m 软件上限，只有右臂根据本地反馈施加二阶屏障。
2. 保持暂停，把通信延迟从 30 ms 拖到 0 ms，再恢复 30 ms。关闭 HOCBF，观察越界和急停锁存。左上角下拉可将 ClampOnly 换为 Raw。
3. 切到“通信故障”。时间轴定位到 0.325 s 看安全阻尼，定位到 0.407 s 看拒绝旧包。“力矩冲击”显示两轴峰值变化率和雨流比。
4. 进入“历史证据”，选择 G1 的落地断连工况。七轴峰值下降的同时，V2 更早跌倒，29 轴累计载荷比上升。进入“快速接入”可复制 YAML、五行 Python 与含驱动判断的 C++20 控制拍。

[![分屏实时实验，30 ms 延迟](media/hero.webp)](media/walkthrough.mp4)

## 可复核的结论

| 检查 | 本地结果 | 原始记录或可执行入口 |
| --- | --- | --- |
| C++20 Debug / Release | 各 35/35 CTest 通过，独立下游工程分别验证安装后查找和本地 FetchContent | [Debug](docs/evidence/ctest-Debug.txt) · [Release](docs/evidence/ctest-Release.txt) · [外部工程](tests/consumer/CMakeLists.txt) |
| 分配计数 | 每种构建各两组 32 轴 × 10,000 步，C++ new 和五类 C 分配入口均为 0。16 行组 10,000 帧均收敛，正对照有效 | [探针源码](cpp/tests/allocation_test.cpp) |
| 原库、新库、WASM | 6 组 × 512 帧，共 3,072 帧、41,984 个轴样本。离散字段一致，除 `solve_us` 外连续量最大绝对误差 0，力矩最大绝对误差 0 N·m | [逐组统计与指纹](docs/evidence/parity.json) · [输入生成器](tests/parity/vectors.mjs) |
| 独立数值参考 | 普通投影 2,000 帧最大差 3.42879516 × 10⁻⁹ N·m。HOCBF 2,000 帧最大差 5.39324141 × 10⁻¹¹ N·m | [普通投影](docs/evidence/reference.txt) · [HOCBF](docs/evidence/reference_v2.txt) |
| Python 包 | 全新 venv 内 `pip install .`，[pytest 58 项通过](docs/evidence/pytest.txt)。由 sdist 重建 CPython 3.10 Linux x86-64 wheel，在第二个空 venv 安装并完成待机与激活 | [分发验证](docs/evidence/distribution.json) · [测试](tests/python) |
| 三个示例 | 74 拍快速接入，三条 1,500 拍 2R 闭环，正常和故障各 1,000 拍通用适配器。曲线 SVG 经浏览器实际渲染 | [对比图](media/delayed-arm.svg) · [2R 数值](docs/evidence/arm.json) · [适配器载荷谱](docs/evidence/rainflow.json) |
| 浏览器与 Python | 4,500 帧 × 9 个通道共 40,500 项，最大绝对差 2.362554596402333 × 10⁻¹³。3 场景 × 2 开关 × 81 延迟值共 486 组扫描通过 | [物理对拍](docs/evidence/physics.json) |
| 浏览器回归 | 本地文件与本机 HTTP 子路径各 3 个尺寸，均切换中英文。6 组共检查 66 次重算。单文件版另在空目录按桌面、手机两个尺寸验证，每次只有一个文档请求。8 组外链请求、控制台错误及警告均为 0 | [浏览器记录](docs/evidence/browser.json) · [Playwright 用例](tests/browser.cjs) |
| 配置导出 | 在隔离页面捕获复制按钮提交的原文，6 轴、2 ms 周期，HOCBF 开关两套配置各运行 Python 4 拍并检查负限位，C++ 各运行 20 拍并检查首拍撤使能 | [Python](tests/consumer/check_snippet.py) · [C++](tests/consumer/snippet_driver.cpp) |
| 内存与队列 | ASan / UBSan 下 30,000 个随机控制帧，另有 100,000 条双线程 FIFO 消息完整传递 | [压力检查](docs/evidence/sanitizer.txt) |
| 历史载荷核查 | 232 份 NPY、120 份 NPZ，逐次核对使能时长与峰值，重算 704 个雨流比值，最大绝对差 0 | [检查结果](docs/evidence/archive.txt) · [352 行明细](docs/evidence/archive.csv) |
| 原仓只读保护 | 共 33,718 个条目，包含 29,156 个普通文件、4,537 个目录、25 个符号链接。新增、删除、修改均为 0 | [前后指纹](docs/evidence/reference-check.json) |
| 隐私和发布内容 | 公开文本、文件名、媒体、解码后的 WASM 和分发包均检查。候选树未保留用户名、机器路径、权重、模型、构建输出或虚拟环境 | [扫描器](scripts/audit.py) · [打包检查](scripts/check_distribution.py) · [许可清单](THIRD_PARTY_LICENSES.md) |

### 1. 开源核心本机耗时

Ubuntu 22.04 / WSL2、x86-64、Intel Core i5-14600KF、GCC 11.4、Release。每批每种配置预热 2,000 步，计时 100,000 次完整 `step()`，未将输入合成和出队计入。下表汇总 RC2 同一个 Release 构建连续 15 批的结果。每列取 15 批各自分位数的中位数，保留[全部 135 行](docs/evidence/bench-release.csv)。

| 29 轴 HOCBF | P50 | P95 | P99 | P99.9 |
| --- | ---: | ---: | ---: | ---: |
| 0 行耦合约束 | 0.867 µs | 0.986 µs | 1.126 µs | 5.406 µs |
| 8 行 | 1.898 µs | 3.771 µs | 8.355 µs | 25.791 µs |
| 16 行 | 3.166 µs | 9.057 µs | **19.547 µs** | 57.061 µs |

29 轴、16 行的 15 个 P99 范围为 19.140–19.947 µs。首页徽章取这 15 批中位数。另有[三次媒体复验前的计时](docs/evidence/bench-media.csv)，每次各 5 批，中位数分别为 20.012、19.764、19.604 µs。这 15 批中有 5 批高于 20 µs，最高 22.714 µs。该压力工况每批有 99,294 帧出现耦合行松弛。求解收敛不能证明软约束全部满足。历史原表同配置的 P99 为 [19.093 µs](docs/evidence/bench-archive.csv)，在归档页单列。主机耗时无法代替最坏时延或实机调度验证。

[RC2 最终独立复验](docs/evidence/bench-recheck.csv)的另 5 批 P99 中位数为 **21.074 µs**。合并 RC2 的全部 35 批，批次 P99 中位数为 **19.682 µs**，范围 19.052–22.714 µs，9 批超过 20 µs。[RC1 数据](docs/evidence/bench-rc1.csv)另列。

零堆分配的测量范围是构造完成后的 C++ 控制路径。配置字符串、Python 调用、浏览器运行时、导出和记录工具另计。当前 ABI 的管线对象含 256 帧环形队列，约 704 KiB，部署时要预留空间。

### 2. 新增开放示例

| 30 ms 延迟、肩关节上限 1 rad | Raw | ClampOnly | RoboGuard HOCBF |
| --- | ---: | ---: | ---: |
| 越过上限 | 48 ms | 86 ms | 0 ms |
| 最小余量 | −0.05266 rad | −0.12007 rad | +0.03729 rad |
| 限位反力矩峰值 | 44.03 N·m | 57.88 N·m | 0.00 N·m |

三条闭环各自积分。网页按当前选中的对照组计算相对载荷比，默认 RoboGuard / ClampOnly 约为 0.405。Python 表内三组统一除以 Raw。适配器示例则按使能段统计，故障组 0.973 s、正常组 0.999 s。不同窗口的数值不可直接拼接。延迟达到 80 ms 时保护侧可以一直不动，低载荷并不能说明任务完成。[模型、时序和图例](docs/sandbox.md)

### 3. 历史三机型证据

88 个工况、每个 4 次独立闭环，共 352 次 MuJoCo 仿真。下表各格为 **通过 / 安全降级 / 其他结局**。V1、V2 是历史算法名，开源 V1 是分发版本。此次使用原始时程复核载荷，沿用历史评分标签，未重新仿真整机。

| 机型 | 条件 | Raw | ClampOnly | V1 | V2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| UR5e | 26 | 10 / 0 / 16 | 10 / 0 / 16 | 11 / 6 / 9 | 11 / 8 / 7 |
| Go2 | 32 | 26 / 0 / 6 | 26 / 0 / 6 | 14 / 12 / 6 | 14 / 12 / 6 |
| G1 | 30 | 26 / 0 / 4 | 26 / 0 / 4 | 12 / 13 / 5 | 12 / 14 / 4 |

[按工况配对](docs/evidence/paired.json)，先算每对降幅再取中位数。UR5e、Go2、G1 分别下降约 73%、84%、16%（G1 取七轴）。UR5e 的 10 次尖峰和 2 次越限标签从 12 降至 0，其中 3 次转为奇异跟踪失败。Go2 最坏 D₃ 从 66.97× 降至 3.51×，分别来自极端扰动和 16 ms 延迟。Go2 的 12 个、G1 的 14 个 Raw 通过工况中，V2 触发降级或阻尼而未跌倒，归为安全降级。

- **UR5e** 仍有 5 次奇异跟踪失败和 2 次失去接触。组合故障擦拭中，V2 相比 Raw 降低了力矩变化率峰值，但力 RMSE 从 1.677 升至 1.804 N。
- **Go2** 的 V2 有 4 次跌倒、2 次速度跟踪不达标。20 ms 延迟时，V2 在 1.769 s 跌倒，Raw 在 2.108 s 跌倒。V2 使能只有 1.670 s。UR5e 和 Go2 的雨流分母都是各自任务的无故障 Raw。
- **G1** 的 V2 有 4 次跌倒。落地断连 200 ms 时，V2 在 14.780 s 跌倒，早于 Raw 的 14.920 s。共同事件窗 [14.38, 14.78) s 内，七轴峰值从 85,986 降至 50,200 N·m/s，29 轴相对同工况 Raw 的两档雨流比却升至 1.168 和 1.138。

[统计定义](docs/evidence.md) · [原始文件 SHA-256](docs/evidence/provenance.json) · [核查脚本](scripts/archive.py)

## 目录与体验命令

| 位置 | 用途 |
| --- | --- |
| [cpp](cpp) · [cmake](cmake) | C++20 静态库、头文件、单元测试、基准和可重定位 CMake 导出 |
| [python](python) · [packaging](packaging) | pybind11、Guardrail、YAML、遥测、雨流和源码包元数据清理 |
| [examples](examples) | 5 行快速接入、2R 闭环、1 kHz 通用适配器 |
| [wasm](wasm) · [playground](playground) | 固定缓冲区桥接、双语页面、物理积分、画布和配置生成 |
| [docs](docs) · [media](media) | 数学、数据来源、接口说明、测量结果和展示素材 |
| [tests](tests) · [scripts](scripts) | 独立求解器、跨目标对拍、两种 CMake 客户端、浏览器和分发验收 |
| [CI](.github/workflows/ci.yml) · [Pages](.github/workflows/pages.yml) | CI 只验证。Pages 模板仅接受手动触发，打包与部署权限分离，站点附带许可证与通知。 |

在项目根目录、已备好工具链的独立虚拟环境中运行以下命令。首次安装需要 C++20 编译器、Python 开发头文件和本地可用的依赖。本次离线构建使用预先准备的 wheel 目录和 pybind11 2.13.6 头文件。它们未打包进源码仓库。

```sh
python -m pip install .
python examples/01_quickstart_5lines.py
python examples/02_delayed_arm_rescue.py
python examples/03_mujoco_or_generic_adapter_template.py
```

```sh
cmake -S . -B out/core -DCMAKE_BUILD_TYPE=Release
cmake --build out/core --config Release
cmake --install out/core --config Release --prefix "$PWD/out/install"
```

备齐[离线验证工具](docs/verification.md)后，公开版验收与带历史原始材料的完整验收分别执行以下两条命令，二选一。后者的环境变量指向受保护的原始工程根目录，路径不写入仓库。

```sh
bash scripts/verify_release.sh
bash scripts/verify_release.sh --reference "$REFERENCE_ROOT"
```

复现媒体时另加 `--capture --render-video`，需可用的 Playwright、浏览器和 FFmpeg。请在清洁副本上运行 `python3 -B scripts/audit.py --strict`。除 Git 元数据外，严格模式会检查临时目录和本地构建产物。

## 媒体交付

- [单文件实验台](media/RoboGuard.html) 共 225,099 字节。移动到空目录仍可运行，已内嵌脚本、WASM、精简矩阵、图标和开源许可。使用[生成器](scripts/standalone.py) 可从可读源码重新构建。
- [实时分屏](media/01-motion-lab.png)、[历史矩阵](media/02-archive.png)、[配置生成](media/03-integrate.png) 均为 1920×1080。另附 [390×844 中文界面](media/mobile-cn.png)。
- [首页动图](media/hero.webp) 为 1280×448、5.4 秒循环。[英文演示](media/walkthrough.mp4) 为 38 秒、1080p、24 fps、无音轨，已解码校验全部 912 帧。
- [媒体指纹](docs/evidence/media.json) 与[录制脚本](scripts/record.cjs)供复核。演示使用页面真实控件逐拍推进，字幕和强调框仅用于讲解。[第 4 幕的 12 s 解码帧](docs/evidence/barrier-off.png)同步显示越界 124 ms、急停、琥珀色 0.262× 和 0.363 s 对 1.500 s 的使能时长。

**媒体与隐私复核。** 中间导出曾在压缩帧中检出形似本机路径的短字节串。复核容器元数据、无损压缩截图并重新导出动图和视频后，对最终文件分别使用 RC1 原始规则和 RC2 加强规则扫描。扫描保留对压缩帧、解码后 WASM 和源码包文件头的检查，未设置文件白名单。

## 适用边界与待优化项

1. **实机安全仍待独立评估。** 二阶屏障、功率和额外耦合行有松弛项。硬力矩盒约束使能投影，撤矩不经过同一斜率限制。电机停使能后，机械系统仍可能惯性滑行或跌倒。
2. **当前可复验范围有限。** 本地证据覆盖 Linux x86-64 和 Windows Chrome。移动端为 Playwright 视口仿真。浏览器测试捕获复制请求并运行原文，未操作系统剪贴板。Safari、Firefox、真实手机、原生 macOS / Windows 编译、ARM64 和托管 CI 尚未验证。
3. **接入前需重新标定。** 默认惯量、行程、增益和阻尼是演示参数。补充耦合、接触、饱和、失效后的驱动行为及调度尾延迟测试，再评估特定机器人。
4. **历史复现实验依赖原材料。** 无私有模型时可以复核公开矩阵与运行新示例。完整高频时程和历史整机重跑依赖额外授权材料。已验证的 wheel 仅用于本次本机重装测试，公开目录不夹带机器相关二进制包。

## 发布范围

本次公开 1.0.0rc2 源码、交互实验台、回放与可复核的历史摘要。包管理器分发和独立站点部署需另行验证。许可见 [MIT](LICENSE) 和[第三方说明](THIRD_PARTY_LICENSES.md)。托管构建结果以 [Actions](https://github.com/hertahikaru15552-collab/roboguard-oss/actions) 为准。

[贡献指南](CONTRIBUTING.md) · [架构与原理](docs/architecture.md) · [验证矩阵](docs/verification.md)
