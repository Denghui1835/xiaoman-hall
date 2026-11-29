# 小满的自习室 · 书山有路 StudyTrail

一间能坐下来的自习室。小满在窗边看书，你做题；卡住了点她一下,她递来一张便签。

这是为 **2026.11.29 WaytoAGI AI 切磋大会 · 万物皆可交互（南京站）** 做的融合版样机：

- **场景来自** `StudyTrail-互动样机` 里已经做完的 3D 书房（Three.js + 小满的递便签动作）。
- **题目与讲解来自** FastStudy 的真实题库（9 门课 208 道题中的 77 道，按考频与难度标注）。
- **策略来自** FastStudy 的「距考几天」引擎：同一批题，剩 3 天 / 14 天 / 30 天，给你的东西完全不同。

## 一次交互长什么样

1. 打开就是一间屋子，小满在看书，右边一道题。
2. 选不确定，就点小满（或右下「问小满」）——她递来一张便签，写这题考什么。**便签只给提示，不给答案。**
3. 选一个答案，立刻给三段：考什么 / 为什么容易错 / 记住这一句。
4. 「下一题」继续。切到「14 天」「30 天」，题序和难度会变——这是同一个 App 在不同倒计时下的两张脸。

## 跑起来

纯静态，无后端，无依赖安装：

```bash
# 任意静态服务器
python -m http.server 8080
# 或
node tools/serve.mjs   # 本项目自带，端口 8899
```

打开 http://localhost:8080 即可。直接双击 `index.html` 不行（ES module 需要 http(s)）。

## 文件

```
site/
  index.html     页面结构
  study.css      样式（含倒计时档位、选项、三段讲解）
  study.js       3D 书房 + 题目流程 + 便签
  bank.js        从 FastStudy 导出的题库（77 题）
  xiaoman.glb    小满模型（含递便签动作）
  build/         three.js
  examples/      GLTFLoader 等
tools/
  dump-bank.mjs  从 faststudy-src 的 TS 数据重新导出 bank.js
  serve.mjs      本地静态服务器
```

## 素材与许可

- 3D 场景与角色：书山有路 / StudyTrail 自有资产。
- three.js：MIT。
- 题库：FastStudy 原创题目。

## 说明

本页是**入口样机**：它证明的是"从一间屋子进入学习"这件事能不能成立。完整题库、模拟考、错题本在 FastStudy 本体里。
