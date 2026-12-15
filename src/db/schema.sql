 -- SQLite DDL for Tagged Note Core

-- 1. Documents Table
CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_docs_deleted ON documents(deleted_at);

-- 2. Blocks Table (Atomic Block Entities)
CREATE TABLE IF NOT EXISTS blocks (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL,
    parent_block_id TEXT,
    type TEXT NOT NULL DEFAULT 'paragraph',
    content_json TEXT NOT NULL,
    content_text TEXT NOT NULL,
    sort_order TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_blocks_doc_order ON blocks(document_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_blocks_parent ON blocks(parent_block_id);

-- 3. Tags Table
CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT,
    color TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    aliases TEXT
);

CREATE INDEX IF NOT EXISTS idx_tags_name ON tags(name);
CREATE INDEX IF NOT EXISTS idx_tags_deleted ON tags(deleted_at);

-- 4. Block Tags (Direct / Metadata Tag Bindings, supports multiple instances per tag)
CREATE TABLE IF NOT EXISTS block_tags (
    block_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    instance_id TEXT NOT NULL DEFAULT '',
    preset_id TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (block_id, tag_id, instance_id),
    FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
    FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_block_tags_tag ON block_tags(tag_id);
CREATE INDEX IF NOT EXISTS idx_block_tags_preset ON block_tags(preset_id);

-- 5. Properties Table (Global Reusable Property Library)
CREATE TABLE IF NOT EXISTS properties (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL, -- 'text' | 'number' | 'range' | 'select' | 'tag_ref'
    options_json TEXT,  -- dropdown options or validation constraints
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_properties_name ON properties(name);
CREATE INDEX IF NOT EXISTS idx_properties_deleted ON properties(deleted_at);

-- 6. Tag Properties Association Table (Many-to-Many binding of Tags and Properties)
CREATE TABLE IF NOT EXISTS tag_properties (
    tag_id TEXT NOT NULL,
    property_id TEXT NOT NULL,
    sort_order INTEGER DEFAULT 0,
    PRIMARY KEY (tag_id, property_id),
    FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
    FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tag_props_tag ON tag_properties(tag_id);
CREATE INDEX IF NOT EXISTS idx_tag_props_prop ON tag_properties(property_id);

-- 7. Block Tag Property Values
CREATE TABLE IF NOT EXISTS block_tag_values (
    block_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    instance_id TEXT NOT NULL DEFAULT '',
    property_id TEXT NOT NULL,
    val_json TEXT NOT NULL,       -- structured json value e.g. {"type":"range", "min":25, "max":45}
    val_num_min REAL,             -- indexed lower-bound for range search
    val_num_max REAL,             -- indexed upper-bound for range search
    PRIMARY KEY (block_id, tag_id, instance_id, property_id),
    FOREIGN KEY(block_id) REFERENCES blocks(id) ON DELETE CASCADE,
    FOREIGN KEY(tag_id) REFERENCES tags(id) ON DELETE CASCADE,
    FOREIGN KEY(property_id) REFERENCES properties(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_btv_query ON block_tag_values(tag_id, property_id, val_num_min, val_num_max);

-- 7. Tag Relations (Knowledge Graph Edges)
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

-- 8. Tag Presets (Shortcut Tags / Attribute Presets)
CREATE TABLE IF NOT EXISTS tag_presets (
    id TEXT PRIMARY KEY,
    tag_id TEXT NOT NULL,
    name TEXT NOT NULL,
    icon TEXT,
    color TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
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
