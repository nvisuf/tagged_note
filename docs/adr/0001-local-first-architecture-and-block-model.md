# Local-First Architecture and Atomic Block Model

To ensure instant responsiveness, privacy, and full offline availability for personal knowledge management, we decided to adopt a Local-First architecture using React, Vite, and SQLite (hosted in Tauri for desktop). Instead of storing notes as monolithic document files, content is modeled as atomic Blocks with independent IDs, tags, and properties, edited via Tiptap and stored directly in a structured SQLite database to power relational queries and knowledge graph connections.
