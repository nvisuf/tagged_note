# Tagged Note Core

A local-first, block-based note-taking application combining Notion-like document editing, Tana-like supertag schemas, and knowledge graph relations.

## Language

**Document**:
A top-level named container that manages an ordered hierarchy of Blocks.
_Avoid_: Page, note, article, file

**Block**:
The atomic unit of content (paragraph, heading, media, list item) that has a unique ID and can independently hold tags and attributes.
_Avoid_: Document row, node (when referring to content), paragraph (too narrow)

**Tag**:
A unique conceptual entity identified by a permanent ID (with customizable display name) that acts as a topic label, schema definition, or node in the knowledge graph.
_Avoid_: Category, label, folder

**Tag Property**:
A typed key-value field defined on a Tag that captures structured data (e.g. text, number, date, or a reference to another Tag).
_Avoid_: Field, column, tag attribute

**Tag Relation**:
A directed or undirected semantic connection between two Tags (e.g. Vergil → [弟弟] → Dante).
_Avoid_: Edge, link, connection

**Wikilink**:
An inline bidirectional reference (`[[...]]`) linking to a Document or Tag, enabling two-way navigation and automatic backlink tracking.
_Avoid_: Internal link, cross-reference, hyperlink

**Query**:
A dynamic, persistent filtered view that aggregates Blocks matching specific Tag and Property criteria.
_Avoid_: Search (transient text filtering), filter view
