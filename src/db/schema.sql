-- SQLite DDL for Tagged Note Core (Schema v5)

-- 1. Storage Roots Table
CREATE TABLE IF NOT EXISTS storage_roots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    root_type TEXT NOT NULL DEFAULT 'local', -- 'local_managed' | 'local' | 'removable' | 'nas'
    volume_marker TEXT NOT NULL,
    last_mount_path TEXT,
    is_online INTEGER NOT NULL DEFAULT 1,
    last_seen_at INTEGER NOT NULL
);

-- 2. Folders Table
CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    parent_id TEXT,
    root_id TEXT,
    relative_path TEXT,
    fs_file_id TEXT,
    name TEXT NOT NULL,
    icon TEXT,
    color TEXT,
    sort_order TEXT NOT NULL DEFAULT 'a0',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    FOREIGN KEY(parent_id) REFERENCES folders(id) ON DELETE SET NULL,
    FOREIGN KEY(root_id) REFERENCES storage_roots(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_folders_deleted ON folders(deleted_at);
CREATE INDEX IF NOT EXISTS idx_folders_fs_id ON folders(root_id, fs_file_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_folders_root_path
    ON folders(root_id, relative_path) WHERE root_id IS NOT NULL AND deleted_at IS NULL;

-- 3. Documents Table
CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'note', -- 'note' | 'inbox' | 'canvas'
    sort_order TEXT NOT NULL DEFAULT 'a0',
    sort_mode TEXT NOT NULL DEFAULT 'manual',
    manual_order_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_docs_deleted ON documents(deleted_at);
CREATE INDEX IF NOT EXISTS idx_docs_folder ON documents(folder_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_docs_kind_folder
    ON documents(kind, folder_id, sort_order) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_docs_created
    ON documents(created_at) WHERE deleted_at IS NULL;

-- 3b. Sync Groups Table (Shared content source for Synced Boxes)
CREATE TABLE IF NOT EXISTS sync_groups (
    id TEXT PRIMARY KEY,
    content_json TEXT NOT NULL,
    content_text TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

-- 4. Blocks Table (Atomic Block Entities)
CREATE TABLE IF NOT EXISTS blocks (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    parent_block_id TEXT,
    sync_group_id TEXT REFERENCES sync_groups(id) ON DELETE SET NULL,
    type TEXT NOT NULL DEFAULT 'paragraph',
    content_json TEXT NOT NULL,
    content_text TEXT NOT NULL,
    sort_order TEXT NOT NULL,
    effective_at INTEGER NOT NULL DEFAULT 0,
    effective_at_has_time INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_blocks_doc_order ON blocks(document_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_blocks_parent ON blocks(parent_block_id);
CREATE INDEX IF NOT EXISTS idx_blocks_deleted ON blocks(document_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_blocks_sync_group ON blocks(sync_group_id);
CREATE INDEX IF NOT EXISTS idx_blocks_effective_at
    ON blocks(effective_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_blocks_created
    ON blocks(created_at) WHERE deleted_at IS NULL;

-- 5. Assets Table
CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    root_id TEXT NOT NULL,
    folder_id TEXT,
    relative_path TEXT NOT NULL,
    fs_file_id TEXT,
    quick_hash TEXT,
    sha256 TEXT,
    original_name TEXT NOT NULL,
    ext TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    asset_kind TEXT NOT NULL,         -- 'image' | 'video' | 'audio' | 'document' | 'model_3d' | 'other'
    size_bytes INTEGER NOT NULL DEFAULT 0,
    thumb_path TEXT,
    preview_status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'ready' | 'failed'
    rating INTEGER NOT NULL DEFAULT 0,
    annotation TEXT NOT NULL DEFAULT '',
    source_url TEXT,
    meta_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    missing_at INTEGER,
    deleted_at INTEGER,
    FOREIGN KEY(root_id) REFERENCES storage_roots(id) ON DELETE RESTRICT,
    FOREIGN KEY(folder_id) REFERENCES folders(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_root_path
    ON assets(root_id, relative_path) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_assets_folder ON assets(folder_id);
CREATE INDEX IF NOT EXISTS idx_assets_kind ON assets(asset_kind);
CREATE INDEX IF NOT EXISTS idx_assets_quick_hash ON assets(quick_hash);
CREATE INDEX IF NOT EXISTS idx_assets_sha256 ON assets(sha256);
CREATE INDEX IF NOT EXISTS idx_assets_fs_id ON assets(root_id, fs_file_id);
CREATE INDEX IF NOT EXISTS idx_assets_deleted ON assets(deleted_at);
CREATE INDEX IF NOT EXISTS idx_assets_created
    ON assets(created_at) WHERE deleted_at IS NULL;

-- 6. Block Assets Reference Table
CREATE TABLE IF NOT EXISTS block_assets (
    block_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'embed', -- 'inline' | 'embed' | 'attachment'
    created_at INTEGER NOT NULL,
    PRIMARY KEY (block_id, asset_id, role),
    FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
    FOREIGN KEY(asset_id) REFERENCES assets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_block_assets_asset ON block_assets(asset_id);

-- 7. Tags Table
CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT,
    color TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    aliases TEXT,
    description TEXT NOT NULL DEFAULT '',
    avatar_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
    banner_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
    badge_style_json TEXT,
    instance_ui_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_tags_name ON tags(name);
CREATE INDEX IF NOT EXISTS idx_tags_deleted ON tags(deleted_at);
CREATE INDEX IF NOT EXISTS idx_tags_created
    ON tags(created_at) WHERE deleted_at IS NULL;

-- 8. Polymorphic Entity Tags (replaces legacy block_tags)
CREATE TABLE IF NOT EXISTS entity_tags (
    entity_type TEXT NOT NULL,        -- 'folder' | 'document' | 'block' | 'asset' | 'tag' | 'preset'
    entity_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    instance_id TEXT NOT NULL DEFAULT '',
    preset_id TEXT,
    is_primary INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (entity_type, entity_id, tag_id, instance_id),
    FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_et_type_tag ON entity_tags(entity_type, tag_id);
CREATE INDEX IF NOT EXISTS idx_et_tag ON entity_tags(tag_id);
CREATE INDEX IF NOT EXISTS idx_et_preset ON entity_tags(preset_id);
CREATE INDEX IF NOT EXISTS idx_et_tag_tagged_at
    ON entity_tags(tag_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_et_tagged_at
    ON entity_tags(created_at);
CREATE INDEX IF NOT EXISTS idx_et_entity
    ON entity_tags(entity_type, entity_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_et_entity_primary
    ON entity_tags(entity_type, entity_id) WHERE is_primary = 1;

-- 9. Properties Table (Global Reusable Property Library)
CREATE TABLE IF NOT EXISTS properties (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL, -- 'text' | 'number' | 'range' | 'select' | 'multi_select' | 'tag_ref' | 'date' | 'date_range' | 'checkbox'
    options_json TEXT,  -- dropdown options or validation constraints
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_properties_name ON properties(name);
CREATE INDEX IF NOT EXISTS idx_properties_deleted ON properties(deleted_at);

-- 10. Tag Properties Association Table (Many-to-Many binding of Tags and Properties)
CREATE TABLE IF NOT EXISTS tag_properties (
    tag_id TEXT NOT NULL,
    property_id TEXT NOT NULL,
    sort_order INTEGER DEFAULT 0,
    inheritable INTEGER NOT NULL DEFAULT 1,
    visibility TEXT NOT NULL DEFAULT 'always', -- 'always' | 'popover_only' | 'hidden'
    PRIMARY KEY (tag_id, property_id),
    FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
    FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tag_props_tag ON tag_properties(tag_id);
CREATE INDEX IF NOT EXISTS idx_tag_props_prop ON tag_properties(property_id);

-- 11. Polymorphic Entity Tag Property Values (replaces legacy block_tag_values)
CREATE TABLE IF NOT EXISTS entity_tag_values (
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    instance_id TEXT NOT NULL DEFAULT '',
    property_id TEXT NOT NULL,
    val_json TEXT NOT NULL,
    val_num_min REAL,
    val_num_max REAL,
    PRIMARY KEY (entity_type, entity_id, tag_id, instance_id, property_id),
    FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
    FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_etv_query
    ON entity_tag_values(tag_id, property_id, entity_type, val_num_min, val_num_max);
CREATE INDEX IF NOT EXISTS idx_etv_property
    ON entity_tag_values(property_id, entity_type, val_num_min, val_num_max);

-- 12. Tag Relations (Knowledge Graph Edges)
CREATE TABLE IF NOT EXISTS tag_relations (
    id TEXT PRIMARY KEY,
    source_tag_id TEXT NOT NULL,
    relation_name TEXT NOT NULL,
    target_tag_id TEXT NOT NULL,
    inverse_name TEXT,
    is_bidirectional INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    FOREIGN KEY(source_tag_id) REFERENCES tags(id) ON DELETE CASCADE,
    FOREIGN KEY(target_tag_id) REFERENCES tags(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tag_rel_source ON tag_relations(source_tag_id);
CREATE INDEX IF NOT EXISTS idx_tag_rel_target ON tag_relations(target_tag_id);

-- 13. Tag Presets (Shortcut Tags / Attribute Presets)
CREATE TABLE IF NOT EXISTS tag_presets (
    id TEXT PRIMARY KEY,
    tag_id TEXT NOT NULL,
    name TEXT NOT NULL,
    icon TEXT,
    color TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    aliases TEXT,
    description TEXT NOT NULL DEFAULT '',
    avatar_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
    banner_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
    badge_style_json TEXT,
    FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tag_presets_tag ON tag_presets(tag_id);
CREATE INDEX IF NOT EXISTS idx_tag_presets_name ON tag_presets(name);
CREATE INDEX IF NOT EXISTS idx_tag_presets_deleted ON tag_presets(deleted_at);

CREATE TABLE IF NOT EXISTS tag_preset_values (
    preset_id TEXT NOT NULL,
    property_id TEXT NOT NULL,
    val_json TEXT NOT NULL,
    PRIMARY KEY (preset_id, property_id),
    FOREIGN KEY(preset_id) REFERENCES tag_presets(id) ON DELETE CASCADE,
    FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tpv_preset ON tag_preset_values(preset_id);
CREATE INDEX IF NOT EXISTS idx_tpv_property ON tag_preset_values(property_id);

-- 14. Polymorphic Orphan Cleanup Triggers (require PRAGMA recursive_triggers = ON)
CREATE TRIGGER IF NOT EXISTS trg_folders_delete_tags AFTER DELETE ON folders BEGIN
    DELETE FROM entity_tags WHERE entity_type = 'folder' AND entity_id = OLD.id;
    DELETE FROM entity_tag_values WHERE entity_type = 'folder' AND entity_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_documents_delete_tags AFTER DELETE ON documents BEGIN
    DELETE FROM entity_tags WHERE entity_type = 'document' AND entity_id = OLD.id;
    DELETE FROM entity_tag_values WHERE entity_type = 'document' AND entity_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_blocks_delete_tags AFTER DELETE ON blocks BEGIN
    DELETE FROM entity_tags WHERE entity_type = 'block' AND entity_id = OLD.id;
    DELETE FROM entity_tag_values WHERE entity_type = 'block' AND entity_id = OLD.id;
END;

-- 15. Document Snapshots Table (Schema v2)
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

CREATE TRIGGER IF NOT EXISTS trg_assets_delete_tags AFTER DELETE ON assets BEGIN
    DELETE FROM entity_tags WHERE entity_type = 'asset' AND entity_id = OLD.id;
    DELETE FROM entity_tag_values WHERE entity_type = 'asset' AND entity_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_tags_delete_self_entity_tags AFTER DELETE ON tags BEGIN
    DELETE FROM entity_tags WHERE entity_type = 'tag' AND entity_id = OLD.id;
    DELETE FROM entity_tag_values WHERE entity_type = 'tag' AND entity_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_presets_delete_self_entity_tags AFTER DELETE ON tag_presets BEGIN
    DELETE FROM entity_tags WHERE entity_type = 'preset' AND entity_id = OLD.id;
    DELETE FROM entity_tag_values WHERE entity_type = 'preset' AND entity_id = OLD.id;
END;

-- 16. Daily Activity Table (Schema v5)
CREATE TABLE IF NOT EXISTS daily_activity (
    day_key TEXT NOT NULL,            -- local date 'YYYY-MM-DD'
    entity_type TEXT NOT NULL,        -- 'document' | 'block' | 'asset' | 'tag'
    entity_id TEXT NOT NULL,
    action TEXT NOT NULL,             -- 'created' | 'edited'
    last_at INTEGER NOT NULL,         -- last timestamp (ms) for that day/action
    PRIMARY KEY (day_key, entity_type, entity_id, action)
);

CREATE INDEX IF NOT EXISTS idx_daily_activity_day_action
    ON daily_activity(day_key, action, entity_type);
CREATE INDEX IF NOT EXISTS idx_daily_activity_entity
    ON daily_activity(entity_type, entity_id);

CREATE TRIGGER IF NOT EXISTS trg_documents_delete_activity AFTER DELETE ON documents BEGIN
    DELETE FROM daily_activity WHERE entity_type = 'document' AND entity_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_blocks_delete_activity AFTER DELETE ON blocks BEGIN
    DELETE FROM daily_activity WHERE entity_type = 'block' AND entity_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_assets_delete_activity AFTER DELETE ON assets BEGIN
    DELETE FROM daily_activity WHERE entity_type = 'asset' AND entity_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_tags_delete_activity AFTER DELETE ON tags BEGIN
    DELETE FROM daily_activity WHERE entity_type = 'tag' AND entity_id = OLD.id;
END;
