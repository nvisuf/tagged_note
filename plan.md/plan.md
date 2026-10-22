# Tagged Note - MVP 方案与架构规格说明书

## 1. 核心定位与设计哲学
- **定位**：本地优先（Local-First）、原子化 Block 驱动、带 Supertag 属性图谱的个人知识管理应用。
- **核心心智**：`标签组合 + 标签属性 + 标签关系`，兼具 Notion 的文档流畅性与 Tana 的结构化图谱能力。

---

## 2. MVP v0.1 功能边界 (Scope Freeze)

### ① 基础 Block 编辑器 (Tiptap / ProseMirror)
- **支持 Block 类型**：
  - 段落（Paragraph）
  - 标题（Heading 1, 2, 3, 4）
  - 待办列表（Checklist）
  - 图片（Image，外置 assets/ 目录）
  - 折叠列表（Details）
- **编辑器交互**：
  - Markdown 快捷输入（`# `, `- `, `[] `, `>` 等）
  - Block 拖拽排序（Drag Handle 手柄）
  - 多选 Block 拖选与批量合并（合并为同一 Block 内的 `Shift+Enter` 软换行多段落，保留排版并融合标签）
  - 段首按退格键（Backspace）合并到上一 Block 内作为新段落
  - 回车拆分（Split）前身保留原 ID 与标签，新生分配全新 ID
  - 双向链接：输入 `[[` 自动联想 Document 或 Tag，支持可点击跳转与底部反向引用（Backlinks）面板。

### ② Tag 与属性系统 (Supertag Engine)
- **打标双入口**：
  1. **正文行内打标**：输入 `#` 呼出标签自动补全，选定后在文本流中以胶囊徽章（Badge）展示，底层自动与当前 Block 绑定。
  2. **块级元数据打标**：通过 Drag Handle 菜单为整个 Block 添加 Tag（开发与测试阶段在 Block 开头徽章展示）。
- **悬浮属性编辑**：
  - 鼠标悬浮在任意 Tag 徽章上方，弹出轻量 Popover 下拉菜单，可直接查看并修改该 Tag 的具体属性值。
- **Tag 属性与多形态值**：
  - 属性名全局通用、可复用。
  - 支持数据类型：文本、确切数值、数值范围（如 25-45 岁、>45 岁）、单选/多选下拉菜单、以及**引用另一个 Tag**（如维吉尔的武器是阎魔刀）。
  - 支持“未知（Unknown）”与“未定义（Undefined）”特殊语义状态。
- **Tag 间语义关系 (Knowledge Graph Links)**：
  - 独立的关系表支持在 Tag 之间建立单向/双向关联（例如：但丁是维吉尔的弟弟、维吉尔和但丁互为宿敌）。

### ③ 集中式 Tag 管理页
- 查看全库所有已创建的 Tag。
- 支持重命名、修改唯一 UID（自动全局无感更新所有引用）、编辑图标。
- 管理 Tag 的默认属性模版与继承关系。

### ④ 检索与动态聚合 (Query & Search)
- **FTS5 全文秒级搜索**：基于 SQLite FTS5 对 Block 纯文本倒排索引快速匹配。
- **结构化动态 Query 视图**：
  - 按单个或多个 Tag 组合筛选 Block 列表。
  - 按属性范围精准过滤（如：筛选所有年龄在 25 到 45 岁的人物）。
- **系统主题**：
  - 完善的夜间模式（Dark Mode）与明亮模式无缝切换。

---

## 3. 技术栈与系统架构

### ① 运行端与前端方案
- **桌面宿主**：Tauri v2（支持 Windows/macOS 打包，未来无缝复用至 Android/iOS）
- **开发与前端框架**：React + TypeScript + Vite
- **UI 与样式系统**：Tailwind CSS + shadcn/ui + Lucide 图标库
- **编辑器引擎**：Tiptap (ProseMirror) + 自定义 BlockNode / TagNode 插件
- **状态管理**：Zustand（轻量、低耦合）

### ② 数据持久化与存储方案
- **数据库**：本地 SQLite（多表关系 + 事务 ACID + FTS5 全文索引）
- **数据访问层**：双引擎 Repository 抽象
  - 浏览器开发环境：`sqlite-wasm`（配合 OPFS 存储，`npm run dev` 秒开快速调试）
  - 桌面打包环境：Tauri 原生 SQLite 驱动（极速底层 I/O）
- **Block 内容存储格式**：
  - `content_json`：存储完整的 Tiptap JSON 节点树，保证富文本 100% 还原。
  - `content_text`：自动抽取的纯文本，注入 SQLite FTS5 倒排索引供毫秒级全文检索。
- **媒体存储**：
  - 图片/视频等媒体文件独立存储在 `assets/{md5}.ext` 文件夹，数据库仅存储相对路径与尺寸元数据。
- **保存机制**：
  - 300~500ms 防抖自动写库 + 失去焦点/切页面即刻强制落盘。

---

## 4. 模块化工程目录规划

```
tagged-note/
├── src/
│   ├── components/       # shadcn/ui 基础组件与通用弹窗
│   ├── editor/           # Tiptap 自定义节点与插件 (Block, Tag, SlashCommand)
│   ├── db/               # 数据库抽象、SQLite 迁移与 Repository 仓储实现
│   ├── store/            # Zustand 状态切片 (editor, document, theme)
│   ├── views/            # 主视图 (DocumentEditor, TagManager, QueryView)
│   └── types/            # TypeScript 领域模型 (Block, Tag, Property, Relation)
```

---

## 5. 架构决策记录 (ADR) 索引
- `docs/adr/0001-local-first-architecture-and-block-model.md`：本地优先与原子化 Block 驱动模型
- `docs/adr/0002-storage-format-ui-stack-and-tag-interaction.md`：UI 技术栈、混合存储格式与标签双入口
- `docs/adr/0003-block-ordering-lifecycle-and-properties.md`：Block 层级排序、合并生命周期与高级属性值
- `docs/adr/0004-media-storage-state-and-project-structure.md`：外置媒体资源、Zustand 状态管理与工程模块化规范
