# Markdown Interact

Click to find the source. Double-click to edit the text.

## Mermaid flowchart

```mermaid
flowchart LR
  A["Write Markdown"] --> B["Review preview"]
  B --> C{"Ready?"}
  C -->|Yes| D["Share document"]
  C -->|Edit| A
```

## PlantUML sequence

```plantuml
@startuml
skinparam backgroundColor transparent
skinparam shadowing false
actor Writer
participant Preview
Writer -> Preview: Open document
Preview --> Writer: Show diagrams
Writer -> Preview: Edit a label
Preview --> Writer: Update Markdown
@enduml
```

## Markdown content

Keep **formatting**, links, lists and tables in the same document.

| Gesture | Action |
| --- | --- |
| Click a label | Select its source |
| Double-click text | Edit the verified field |
| Command/Ctrl + Enter | Apply an undoable edit |
