# RoboGuard

**1.0.0rc2** · C++20 · Python · WebAssembly · [下载离线实验台](https://github.com/hertahikaru15552-collab/roboguard-oss/releases/tag/v1.0.0-rc.2)

[English](README.md) · [单文件实验台](media/RoboGuard.html) · [38 秒演示](media/walkthrough.mp4) · [架构与推导](docs/architecture.md) · [审阅包](REVIEW_PACKET.md)

**RoboGuard 在电机下发前逐拍检查力矩指令的时效，结合关节当前位置和速度，在接近限位时提前制动。**

[![29 轴、16 行耦合约束，15 批主机实测 P99 中位数 19.547 微秒](media/latency.svg)](docs/evidence/bench-release.csv)
[![C++ step 实测零堆分配](media/heap.svg)](docs/evidence/ctest-Release.txt)
![C++20、Python、WebAssembly](media/targets.svg)
[![MIT 许可](media/license.svg)](LICENSE)

[![双关节臂简化仿真。延迟 30 ms 时，左侧简单限幅撞上肩关节限位，右侧 RoboGuard 提前制动。](media/hero.webp)](media/walkthrough.mp4)

### 力矩没超标，为什么还会撞限位？

力矩上限只能限制电机这一拍能施加多大的力。运动中的机械臂仍有惯性，规划器开始刹车时，执行器可能还在执行几十毫秒前的加速指令。RoboGuard 先看包有多旧，再根据本地反馈和动力学估计，在还有制动空间时收紧允许的力矩范围。

**先看效果。** 只带一个文件时，保存并双击 [RoboGuard.html](media/RoboGuard.html)。已有仓库时也可双击 [playground/index.html](playground/index.html)。点右上角“中文”，再点“跳到最小余量”。把通信延迟从 30 ms 拖到 0，观察两组差异。恢复 30 ms 后关闭 HOCBF，可看到越界和急停锁存。页面内置由同一套 C++ 源码编译的 WASM，离线即可运行。[桌面预览](media/01-motion-lab.png) · [手机预览](media/mobile-cn.png) · [动力学模型](docs/sandbox.md)

| 新增双关节臂仿真 · 30 ms 延迟 | Raw | ClampOnly | RoboGuard |
| --- | ---: | ---: | ---: |
| 肩关节越过上限的时长 | 48 ms | 86 ms | 0 ms |
| 最小带符号余量 | −0.0527 rad | −0.1201 rad | +0.0373 rad |
| 肩关节限位反力矩峰值 | 44.03 N·m | 57.88 N·m | 0.00 N·m |

<details>
<summary>展开查看 1.5 秒全程的肩关节位置与力矩曲线</summary>

![30 ms 延迟下的 Raw、ClampOnly 和 RoboGuard 肩关节位置与力矩曲线](media/delayed-arm.svg)

</details>

三种模式各自闭环运行 1.5 s。把延迟改为 0 ms，同一控制器下三组均未越过肩关节上限。可查看[测量值](docs/evidence/arm.json)。这组新仿真单独计数，不计入下方的历史 MuJoCo 归档。

## 五行 Python 观察旧包重放

在仓库根目录使用独立虚拟环境，需要 Python 3.10 以上、Python 开发头文件和 C++20 编译器。构建使用 pybind11，运行依赖 NumPy 和 PyYAML。无需 ROS 或机器人模型。[离线准备](docs/verification.md)

```sh
python -m pip install .
python examples/01_quickstart_5lines.py
```

```python
from roboguard import Guardrail
guard = Guardrail(dof=1, tau_max=8)
for tick, seq in enumerate([0, 1, 2, 3] + [3] * 60 + list(range(64, 74))):
    out = guard.step([40], [0], [0], now=tick / 1000, issued=seq / 1000, seq=seq)
    print(out.state.name, out.drive_enable, out.tau)
```

首拍待机。第 3 号包原样重放 60 拍，观察 `ACTIVE → DEGRADED → SAFE_DAMPING`，以及恢复新包后的状态变化。没有收到包时传 `tau=None`，重放时保留原时间戳和序号。驱动端必须同时处理 **`drive_enable` 和力矩向量**。

| 在仓库根目录运行 | 可以看到什么 |
| --- | --- |
| `python examples/02_delayed_arm_rescue.py` | 三组 1 kHz 平面机械臂闭环，自动保存 `out/arm.svg`、CSV 和 JSON |
| `python examples/03_mujoco_or_generic_adapter_template.py` | 150 ms 断连、旧包重放、急停、显式复位，以及按使能段统计的雨流分析 |
| `python -m roboguard.fatigue out/fault.npy out/nominal.npy --tau-max 8 6 --output out/loads.json` | 独立载荷谱工具，直接读取上个示例的遥测文件，也支持 CSV |

可用 `roboguard.from_yaml("examples/guard.yaml")` 加载配置。[快速接入页](playground/index.html#integrate) 可设置力矩、变化率、对称行程、周期、超时和 HOCBF，并生成同一组参数的 YAML、五行 Python 和 C++20 控制拍。[接口说明](docs/integration.md) 介绍零复制输入视图、可复用输出、遥测导出和时序约定。

## 三行 CMake 接入

默认只构建 C++20 静态库，需要 CMake 3.20 以上和标准库。GoogleTest、Eigen 仅用于测试。

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release
cmake --install build --config Release --prefix "$PWD/out/install"
```

在下游工程中把 `CMAKE_PREFIX_PATH` 指向上述安装前缀。

```cmake
find_package(RoboGuard 1 CONFIG REQUIRED)
add_executable(controller main.cpp)
target_link_libraries(controller PRIVATE RoboGuard::core)
```

如果将本仓库放在工程的 `vendor/roboguard` 下，可用下面三行替换 `find_package`，链接目标保持不变。

```cmake
include(FetchContent)
FetchContent_Declare(RoboGuard SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/vendor/roboguard")
FetchContent_MakeAvailable(RoboGuard)
```

[完整下游示例](tests/consumer/main.cpp) · [C++ 头文件](cpp/include/roboguard) · [分配计数与验收](docs/verification.md)

## 在控制回路中的位置

```mermaid
flowchart LR
    P[规划器指令包] --> W[计划龄与序号检查]
    W --> F[状态机]
    J[本地反馈] --> F
    J --> Q[力矩硬约束与二阶屏障软约束]
    F --> Q
    Q --> D[驱动使能与力矩]
    D --> J
    Q -. 有界队列 .-> T[控制线程外导出遥测]
```

内核支持 **32 轴和额外 16 行耦合软约束**。在驱动使能、投影成功的控制拍内，力矩幅值和变化率受硬约束。二阶高阶控制屏障函数（HOCBF）允许松弛，机械臂仍可能越界。评估时应一起看松弛量、撤矩事件和跟踪误差。[数学推导与失效处理](docs/architecture.md)

## 开源候选版的本机复测

WSL2 下的 Linux x86-64，Intel Core i5-14600KF，GCC 11.4，Release 构建。每种配置先预热 2,000 步，再计时 100,000 次完整 `step()`。表格取 **15 批各自分位数的中位数**。

| 29 轴，开启 HOCBF | P50 | P99 | P99.9 |
| --- | ---: | ---: | ---: |
| 0 行耦合约束 | 0.867 µs | 1.126 µs | 5.406 µs |
| 8 行 | 1.898 µs | 8.355 µs | 25.791 µs |
| 16 行 | 3.166 µs | **19.547 µs** | 57.061 µs |

- 表格采用[主测 15 批](docs/evidence/bench-release.csv)。把[制作媒体前的 15 批](docs/evidence/bench-media.csv)和[最终干净构建的 5 批](docs/evidence/bench-recheck.csv)也计入后，29 轴、16 行的 **35 批 P99 中位数为 19.682 µs**，其中 9 批超过 20 µs，最高 22.714 µs。主机计时不能保证最坏时延。
- [Debug](docs/evidence/ctest-Debug.txt) 和 [Release](docs/evidence/ctest-Release.txt) 各进行了两组 32 轴、10,000 步测试，含 16 行耦合屏障工况。C++ new 和受监测的 C 分配入口调用均为 0。范围限于所测 C++ 控制路径，构造、Python、浏览器运行时和文件导出另计。
- [3,072 帧对拍](docs/evidence/parity.json)覆盖 41,984 个轴样本。排除主机计时字段后，抽离库、原静态库与 WebAssembly 的最大绝对误差为 0。[独立 SciPy 求解器](docs/evidence/reference_v2.txt)在 2,000 帧 HOCBF 对照中的最大差为 5.39324141 × 10⁻¹¹ N·m。

## 历史 MuJoCo 归档

**88 个工况 × 4 种独立闭环模式，共 352 次仿真。** 每格依次为 **通过 / 安全降级 / 其他结局**。表内 V1、V2 是历史算法名，本次开源包版本为 1.0.0rc2。

| 任务 | 试验数 | Raw | ClampOnly | V1 | V2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| UR5e · 擦拭和近腕奇异 | 104 | 10 / 0 / 16 | 10 / 0 / 16 | 11 / 6 / 9 | 11 / 8 / 7 |
| Go2 · 对角小跑 | 128 | 26 / 0 / 6 | 26 / 0 / 6 | 14 / 12 / 6 | 14 / 12 / 6 |
| G1 · 支撑、转向、落地 | 120 | 26 / 0 / 4 | 26 / 0 / 4 | 12 / 13 / 5 | 12 / 14 / 4 |

<!-- paired-results:start -->

| 机型 · 配对数 | 峰值变化率中位数，Raw → V2（N·m/s）| 逐对降幅中位数 | 风险标签，Raw → V2 |
| --- | ---: | ---: | --- |
| UR5e · 26 | 31,289 → 8,000 | **73%** | 尖峰或越限 12 → 0 |
| Go2 · 32 | 21,480 → 3,400 | **84%** | 跌倒 4 → 4 |
| G1（7 轴） · 30 | 45,967 → 40,160 | **16%** | 跌倒 4 → 4 |

按机型、任务、工况逐一配对，每对先算 `1 − V2 / Raw`，再取中位数。前一列分别对两组峰值取中位数。
UR5e 的 10 次力矩尖峰和 2 次越限标签在 V2 中均未出现。Go2 最坏 D₃ 为 **66.97× → 3.51×**，取各模式最大值，峰值对应不同工况。

**为什么通过数减少了？** 通信故障注入时，Raw 继续按收到的请求输出，仍受执行器限幅。Go2 的 12 个、G1 的 14 个 Raw 通过工况中，V2 看门狗触发降级或阻尼，机器人没有跌倒，因此单列为 `DEGRADED_SAFE`，不计入 `PASS`。

<!-- paired-results:end -->

**仍然失败的工况。** UR5e V2 仍有 2 次失去接触和 5 次奇异跟踪失败。Go2 在 20 ms 延迟下，V2 于 1.769 s 跌倒，早于 Raw 的 2.108 s。G1 在落地断连时，V2 早跌倒 140 ms，七轴峰值虽下降，29 轴三次方载荷比却升到 1.168。安全降级单列，不计为任务通过。

[交互矩阵](playground/index.html#evidence) · [352 条记录](docs/evidence/archive.csv) · [统计口径与局限](docs/evidence.md) · [源数据指纹](docs/evidence/provenance.json)

本仓库仅提供历史仿真的精简结果，不含私有模型、策略权重或动作片段，不能单独重跑上述三种整机实验。RoboGuard 是工程研究组件，未经实机安全认证。接入实际系统时须保留独立驱动保护并进行整机验证。

## 验收与贡献

按[离线验证说明](docs/verification.md)备好依赖后执行 `bash scripts/verify_release.sh`。公开流程可独立运行。[审阅包](REVIEW_PACKET.md) 还记录了在原始资料可用时所做的额外核查。

[贡献指南](CONTRIBUTING.md) · [MIT 许可](LICENSE) · [第三方许可](THIRD_PARTY_LICENSES.md)


### 项目范围与分工

本仓库从[原研究项目](https://github.com/hertahikaru15552-collab/roboguard)中独立整理了控制库和交互实验台。历史对照取自仿真，双关节演示有独立模型和参数。实现、实验分析和展示使用了 Codex 辅助。结论只适用于给出的仿真条件。
