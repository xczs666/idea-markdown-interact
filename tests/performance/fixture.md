# Preview performance fixture

This deterministic document exercises prose, tables, PlantUML and Mermaid in
the actual IDEA preview. It contains no remote assets or private project data.

## Overview

| Property | Value |
| --- | --- |
| Rendering | Local |
| Source | Markdown |
| Diagrams | Three |
| Tables | Six |
| Completion | DOM, diagrams, fonts and editing bridge ready |

The benchmark measures the complete interaction, including the configured
refresh delay, local renderer request, page replacement and diagram completion.
The first preview is reported separately from steady-state interactions.

## Request fields

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| requestId | String | Yes | Unique request identifier |
| accountId | String | Yes | Fixture account identifier |
| amount | Number | Yes | Amount in minor units |
| currency | String | Yes | Three-letter currency code |
| reference | String | No | Optional reference |
| category | String | Yes | Processing category |
| description | String | No | Human-readable description |
| timestamp | String | Yes | Request creation time |

## Response fields

| Field | Type | Description |
| --- | --- | --- |
| status | String | Processing result |
| message | String | Result description |
| requestId | String | Original request identifier |
| processedAt | String | Completion time |
| total | Number | Calculated total |
| remaining | Number | Remaining amount |
| items | Array | Processed fixture records |

## Processing sequence

```plantuml
@startuml
title Local request processing
actor Operator
participant Editor
participant Preview
participant Renderer
Operator -> Editor: Change source
Editor -> Preview: Request refreshed content
Preview -> Renderer: Render Markdown
Renderer --> Preview: Return HTML and diagram sources
Preview -> Preview: Render inline diagrams
Preview -> Preview: Wait for local fonts
Preview --> Operator: Ready to interact
@enduml
```

## Validation rules

| Rule | Input | Expected result |
| --- | --- | --- |
| Required identifier | Present | Accepted |
| Missing identifier | Empty | Rejected |
| Positive amount | Greater than zero | Accepted |
| Negative amount | Less than zero | Rejected |
| Currency | Known value | Accepted |
| Unknown currency | Unsupported value | Rejected |
| Duplicate reference | Existing value | Existing result |
| Source conflict | Changed revision | Retry required |

## Processing flow

```plantuml
@startuml
title Preview lifecycle
start
:Receive Markdown source;
if (Panel is active?) then (yes)
  :Debounce repeated requests;
  :Render local content;
  if (Request is current?) then (yes)
    :Replace preview page;
    :Render diagrams and bind editing;
  else (no)
    :Ignore obsolete result;
  endif
else (no)
  :Ignore late callback;
endif
stop
@enduml
```

## State transitions

| State | Trigger | Next state |
| --- | --- | --- |
| Initial | Open document | Loading |
| Loading | Complete render | Ready |
| Ready | Modify source | Loading |
| Ready | Reload | Loading |
| Ready | Close tab | Disposed |
| Disposed | Late callback | Disposed |
| Disposed | Open document | New panel |

## Component relationships

```mermaid
flowchart LR
    Source[Markdown source] --> Schedule[Refresh scheduling]
    Schedule --> Render[Local renderer]
    Render --> Page[Preview page]
    Page --> Diagrams[Inline diagrams]
    Diagrams --> Bridge[Editing bridge]
    Bridge --> Ready[Ready to interact]
```

## Acceptance scenarios

| Scenario | Action | Completion condition |
| --- | --- | --- |
| Reload | Explicitly reload preview | New page and completed diagrams |
| Source update | Append one paragraph | New paragraph and completed diagrams |
| Burst update | Append five paragraphs | Latest paragraph and completed diagrams |
| Reopen | Close and reopen document | New panel and completed diagrams |
| Error handling | Invalid render | Failed measurement |
| Baseline check | Compare compatible runs | p50 and p95 within regression policy |

## Notes

Every measured operation must retain all six tables and all three diagrams.
Warmup operations follow the same code paths as measured operations. Failed
renders and incomplete measurements cannot become successful timing samples.
