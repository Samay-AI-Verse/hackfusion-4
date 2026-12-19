# SamadhanSetu — Database ER Diagram & CSV Mapping

```mermaid
erDiagram
    USERS ||--o{ GRIEVANCE_DRAFTS : creates
    GRIEVANCE_DRAFTS ||--o| GRIEVANCES : confirmed_into
    USERS ||--o{ GRIEVANCES : submits
    USERS ||--o{ HUMAN_APPROVALS : reviews
    DEPARTMENTS ||--o{ GRIEVANCE_CATEGORIES : owns
    DEPARTMENTS ||--o{ GRIEVANCES : handles
    GRIEVANCE_CATEGORIES ||--o{ GRIEVANCES : classifies
    GRIEVANCES ||--|| GRIEVANCE_EMBEDDINGS : vector_768
    GRIEVANCES ||--o{ GRIEVANCE_STATUS_HISTORY : status_log
    GRIEVANCES ||--o{ AUDIT_LOGS : audit_trail
    GRIEVANCES ||--o{ HUMAN_APPROVALS : hitl_gate
    GRIEVANCES ||--o{ WORK_ORDERS : mock_dispatch
    GRIEVANCES ||--o{ SLA_ALERTS : breach_alerts
    GRIEVANCES ||--o{ NOTIFICATIONS : alerts
    INCIDENT_CLUSTERS ||--o{ CLUSTER_MEMBERS : groups
    GRIEVANCES ||--o{ CLUSTER_MEMBERS : linked_to
```

## CSV Join Keys (`Data/raw/`)
- `grievance_category_master.responsible_department_id` -> `department_directory.department_id` (`20` departments, `30` categories)
- `mock_grievance_history.category_id` -> `grievance_category_master.category_id` (`800` history records)
- `mock_grievance_history.department_id` -> `department_directory.department_id`
- `grievance_embeddings.embedding` -> `vector(768)` (`l3cube-pune/indic-sentence-similarity-sbert`, L2-normalized, HNSW cosine index)
