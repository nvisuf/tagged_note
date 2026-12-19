# 三层防丢与文档历史设计方案

> 日期：2026-12-19  
> 状态：已确认并实施

## 目标与背景

为了防止误删 box 或误清空整篇文档后刷新页面导致数据无法找回，采用**三层互补**的本地优先防丢机制：

1. **整库定时自动备份（`BackupService`）**：防极端事故（数据库损坏、误清空回收站、全局标签改坏）。
2. **Box 软删除进回收站（Schema v2 `blocks.deleted_at`）**：防误删整个 box（保留 `entity_tags`、`entity_tag_values`、`block_assets`）。
3. **文档历史快照 + 右侧历史面板 + 内联对比弹窗（`document_snapshots`）**：防误删 box 内文字、一次性清空多块、需要对比差异或单独捞回某个 box。

明确不拆库：文档、box、素材继续共用 `data/tagged_note.db`（元数据约 5.5 MB），缩略图缓存仍独立于 `data/thumbnails/` 且**不进入备份**。

---

## 第一层：整库定时自动备份

- **目录**：`data/backups/auto/`
- **命名**：
  - 自动备份：`tagged_note_auto_<timestamp>.db`
  - 手动备份：`tagged_note_manual_<timestamp>.db`
  - 升级前备份：保留在 `data/backups/tagged_note_backup_v<from>_<timestamp>.db`
- **引擎**：SQLite 原生 `VACUUM INTO '<tmp>'` → 原子重命名 `renameSync`。不含 `data/thumbnails/`。
- **触发时机**：
  - 服务启动时：若无备份或距最近一次备份超过 30 分钟，异步触发一次自动备份。
  - 运行期间：每 15 分钟检查一次，仅在数据库有变化时才执行备份。
  - 手动触发：回收站 → 「数据备份」页签支持「立即备份」与「打开备份文件夹」。
- **GFS 保留策略（仅清理 `tagged_note_auto_*.db`，永不删手动或升级前备份）**：
  - 最新 12 份无条件保留
  - 最近 7 天每天保留最新 1 份
  - 最近 4 周每周保留最新 1 份

---

## 第二层：Schema v2 与 Box 软删除

### 数据库 DDL（`LATEST_SCHEMA_VERSION = 2`）

- `blocks` 表新增 `deleted_at INTEGER` 及索引 `idx_blocks_deleted(document_id, deleted_at)`。
- 新增 `document_snapshots` 表：

```sql
CREATE TABLE IF NOT EXISTS document_snapshots (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    trigger TEXT NOT NULL, -- 'auto' | 'major_change' | 'manual' | 'before_restore'
    label TEXT,
    summary TEXT NOT NULL DEFAULT '',
    stats_json TEXT NOT NULL DEFAULT '{}',
    snapshot_json TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_doc_snapshots_doc_time
    ON document_snapshots(document_id, created_at DESC);
```

### 软删除与恢复规则

- 空白无实质内容的 box（无文字、无标签、无子 box、无图片/表格/公式/代码块/HTML）及 `dateDivider` 删除时直接硬删，不污染回收站。
- 有实质内容的 box 及其被同时移除的祖先/子树改为 `UPDATE blocks SET deleted_at = ?`，不触发 `AFTER DELETE` 级联清理，完整保留标签、属性值和素材引用。
- 若 TipTap 撤销（`Ctrl+Z`）重新引入刚软删除的 `blockId`，`saveBoxDocToSqlite` 检测 `getBlock(id, true)` 后执行原地恢复（`restoreBlockInPlace`），避免主键冲突。
- 所有业务读取（文档加载、搜索、标签查询、反链、素材引用）均过滤 `deleted_at IS NULL`。
- 回收站「已删 Box」恢复兜底：
  - 原文档与原父 box 仍在：恢复原 `parent_block_id` 与位置。
  - 原文档仍在但原父 box 不在：自动置为顶层并恢复到原文档末尾，提示 `原位置已变，已恢复到《xxx》末尾`。
  - 原文档在回收站：弹窗供用户选择「连同原文档一起恢复」或「恢复到其他文档」。
  - 原文档已彻底删除：弹窗供用户选择现有文档或新建「已恢复的 Box」文档。

---

## 第三层：文档历史快照与对比恢复

### 触发与保留

- **大改动前抢拍（`major_change`）**：保存前检测到一次删掉 ≥2 个实质 box，或字数骤减 ≥50 字且降幅 ≥30%，在写入 SQLite **之前**先拍下旧版快照。
- **常规自动快照（`auto`）**：距上一条快照 ≥5 分钟且内容哈希有变化时拍摄。
- **恢复前自动保底（`before_restore`）**：每次整篇恢复前自动拍摄当前状态。
- **手动存档（`manual`）**：右侧历史抽屉支持写入可选备注，永久保留不自动清理。
- **自动快照保留策略（单篇文档）**：
  - 24 小时内全留
  - 1~7 天每天留 3 份
  - 7~30 天每天留 1 份
  - 30 天以上每周留 1 份
  - 单篇自动快照上限 100 条

### 快照内容与界面

- 快照完整保存：文档标题、所有活跃 `blocks`（含顺序、层级、样式、自定义时间戳）、`entity_tags`、`entity_tag_values`、`block_assets`。
- **右侧边栏抽屉（`DocumentHistoryDrawer`）**：仅读取元数据列表（秒开），显示时间、来源徽章、预计算摘要、`+/-/〜` 统计。
- **内联对比弹窗（`SnapshotDiffModal`，无需等分屏）**：
  - 默认「改动对比」：红删绿增高亮文字与标签/时间戳变化，连续未改动块自动折叠。
  - 可切换「整版预览」与对比基准（「与上一版对比」/「与当前文档对比」）。
  - 每个历史 box 提供「复制 Box」（带样式与标签的剪贴板格式）和「插回当前文档」（重新生成 ID 后追加到文档末尾并保留标签/属性）。
  - 「恢复整篇到此版本」弹出二次确认框；恢复时自动清理碰撞的软删除 ID，并对已不存在的外键 ID（tag/property/asset）做安全过滤。
