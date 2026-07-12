# Teaching Sandbox Memory and Skill System Design

**Date**: 2026-04-15  
**Status**: Draft  
**Depends On**: `2026-04-15-teaching-platform-requirements.md`

## 1. Overview

This document describes how to extend the current `agentserver` codebase into a cloud teaching platform with:

- multi-sandbox support per student
- archive-before-destroy lifecycle
- full transcript retention
- long-term memory extraction
- memory injection into new sandboxes
- skill candidate extraction and later skill activation

The design intentionally builds on current implementation instead of replacing it.

## 2. Current State Assessment

The current codebase already provides a useful foundation.

### 2.1 Existing Capabilities

- `agentserver` already supports multi-tenant workspaces and sandbox lifecycle management.
- Sandbox idle handling already exists through the idle watcher in `cmd/serve.go`.
- Sandbox archive hooks already run before idle pause, manual pause, and manual delete.
- OpenCode persistent user-scoped storage already exists through `internal/process/persistence.go`.
- `TEACHING_MEMORY.md` and `LAST_CLASS.md` are already injected into new OpenCode sandboxes.
- The current archive flow already generates:
  - archive markdown
  - last class handoff
  - refreshed teaching memory

### 2.2 Existing Files and Behaviors

| Area | Current file(s) | Current behavior |
|------|------------------|------------------|
| Idle archive trigger | `cmd/serve.go` | archive before idle pause |
| Manual pause/delete archive | `internal/server/server.go` | archive before pause/delete |
| Archive generation | `internal/server/memory_archive.go` | lightweight archive + handoff + teaching memory |
| Persistent user root | `internal/process/persistence.go` | student-scoped persistent directory |
| Memory injection | `internal/container/manager.go`, `internal/sandbox/manager.go` | inject `TEACHING_MEMORY.md` and `LAST_CLASS.md` into OpenCode config |

### 2.3 Gaps

The current implementation is only the first layer.

- Current archive is lightweight, not full-fidelity transcript archival.
- Current idle policy is mostly pause-oriented, not destroy-oriented.
- Current memory files are document-based, but there is no dedicated archive or memory job model in the database.
- There is no skill extraction pipeline yet.
- There is no teacher review workflow for memory or skill outputs.
- Current quota logic is workspace-centric; teaching product logic may need student-centric quotas.

## 3. Design Principles

- Keep raw data before distilled data.
- Separate runtime state from durable learning state.
- Prefer asynchronous background jobs for archive, summarization, and skill extraction.
- Keep memory scoped and reviewable.
- Start with deterministic file/document injection, then evolve toward selective retrieval.

## 4. Target Architecture

## 4.1 Logical Layers

### Layer A Runtime

- OpenCode sandbox containers or pods
- browser access
- student interaction

### Layer B Durable Archive

- full transcripts
- session metadata
- optional command/file change events

### Layer C Derived Memory

- latest handoff
- long-term teaching memory
- student/course progress summaries

### Layer D Derived Skills

- skill candidates
- approved skills
- injected skill set

## 4.2 High-Level Flow

```text
Student uses sandbox
  -> sandbox becomes idle
  -> system freezes lifecycle transition
  -> full archive exported
  -> latest handoff generated
  -> long-term memory updated
  -> skill candidates extracted
  -> sandbox paused or destroyed
  -> next sandbox starts
  -> memory and approved skills injected
```

## 5. Recommended Scope Model

The platform should model memory and skills across explicit scopes.

### 5.1 Student Scope

- learning profile
- language preference
- recurring mistakes
- stable habits and constraints

### 5.2 Workspace or Course Scope

- course module progress
- current project context
- curriculum-specific constraints

### 5.3 Sandbox Scope

- runtime metadata
- current branch, workdir, active model
- idle and lifecycle state

### 5.4 Session Scope

- full transcript
- session summary
- event timeline

## 6. Lifecycle Design

## 6.1 Recommended Idle Policy

Use a two-stage lifecycle instead of immediate destruction.

### Stage 1 Warm Idle

- sandbox becomes idle
- archive task runs
- sandbox transitions to paused state
- runtime compute is reclaimed
- fast resume remains possible

### Stage 2 Cold Idle

- paused sandbox exceeds longer retention threshold
- final archive verification runs
- sandbox runtime object is deleted
- persistent user memory and archives remain

This minimizes risk while still controlling cost.

## 6.2 State Model

Recommended sandbox states:

- `running`
- `idle_pending_archive`
- `paused`
- `pending_destroy`
- `destroyed`
- `archive_failed`

Recommended archive job states:

- `pending`
- `running`
- `completed`
- `failed`
- `needs_retry`

## 7. Data Model Changes

## 7.1 Keep Existing Files

Continue using the current persistent user root and keep:

- `course/TEACHING_MEMORY.md`
- `course/LAST_CLASS.md`

These are already compatible with OpenCode instruction injection.

## 7.2 Extend Persistent Directory Layout

Recommended structure under the current user-scoped root:

```text
.agentserver/users/<user-id>/
  archive/
    sessions/
      <timestamp>-<sandbox-id>.json
      <timestamp>-<sandbox-id>.md
    exports/
      <session-id>.jsonl
  course/
    TEACHING_MEMORY.md
    LAST_CLASS.md
  memory/
    student_profile.json
    course_progress.json
    memory_history/
  skills/
    candidates/
      <skill-id>.md
      <skill-id>.json
    approved/
      <skill-name>.md
  indexes/
    archive_manifest.json
```

## 7.3 Recommended Database Additions

Add explicit records for archive and derived artifacts.

### `session_archives`

- `id`
- `user_id`
- `workspace_id`
- `sandbox_id`
- `source_session_id`
- `archive_type` (`full`, `summary`, `handoff`)
- `storage_path`
- `status`
- `started_at`
- `completed_at`
- `error_message`

### `student_memories`

- `id`
- `user_id`
- `workspace_id` nullable
- `memory_kind` (`teaching_memory`, `last_class`, `profile`, `course_progress`)
- `content_markdown`
- `version`
- `source_archive_ids`
- `updated_at`

### `skill_candidates`

- `id`
- `user_id`
- `workspace_id`
- `title`
- `summary`
- `content_markdown`
- `source_archive_ids`
- `confidence_score`
- `status` (`candidate`, `approved`, `rejected`)
- `updated_at`

### `archive_jobs`

- `id`
- `sandbox_id`
- `job_type` (`archive`, `memory_refresh`, `skill_extract`)
- `status`
- `attempt_count`
- `payload`
- `last_error`
- `created_at`
- `updated_at`

## 8. Archive Design

## 8.1 Archive Levels

The platform should keep four levels of knowledge.

### L0 Raw Session Archive

- full transcript
- structured metadata
- optional event log

Purpose:

- audit
- replay
- future reprocessing

### L1 Session Handoff

- a concise resume note for the next class

Purpose:

- quick continuity

### L2 Long-Term Teaching Memory

- stable facts and patterns only

Purpose:

- future assistant instruction

### L3 Skill Candidates

- reusable methods derived from multiple sessions

Purpose:

- operationalize repeated knowledge

## 8.2 Archive Trigger Points

Archive should run on:

- idle timeout before pause
- manual pause
- manual delete
- long-idle destroy
- optional explicit "end class" action in the future

## 8.3 Archive Failure Policy

- never destroy runtime state until raw archive is safely persisted
- if memory refresh fails, keep raw archive and mark derived job failed
- allow manual retry from admin or teacher tooling

## 9. Memory Design

## 9.1 Memory Sources

Long-term memory should merge:

- prior `TEACHING_MEMORY.md`
- latest `LAST_CLASS.md`
- selected recent archives
- optional teacher-authored notes

## 9.2 Memory Output Rules

Memory should:

- preserve durable facts
- remove repeated transient details
- avoid raw transcript dumps
- stay short enough to inject on every new sandbox

## 9.3 Injection Strategy

### Initial Strategy

Keep the current instruction-file injection model.

Inject:

- `TEACHING_MEMORY.md`
- `LAST_CLASS.md`
- optionally one generated skill bundle file later

### Future Strategy

Move toward selective retrieval:

- load only the most relevant archives or skills
- reduce prompt bloat

## 10. Skill Design

## 10.1 What Counts as a Skill

A skill is not just a note. It is a reusable teaching or execution pattern, for example:

- how to explain a recurring Java concept to this audience
- how to set up a repeatable project workflow
- how to handle a recurring debugging pattern

## 10.2 Skill Pipeline

### Step 1 Candidate Extraction

- extract repeated patterns from recent archives
- produce a structured skill candidate

### Step 2 Review

- teacher or admin reviews candidate
- candidate becomes approved or rejected

### Step 3 Activation

- approved skill is stored under a stable path
- approved skill becomes injectable into future sandboxes

## 10.3 Recommended First-Phase Safety Rule

Do not auto-inject unreviewed skill candidates in phase 1.

## 11. Service and Job Architecture

## 11.1 Recommended Components

### Component A Sandbox Lifecycle Manager

Responsibilities:

- manage running, pause, destroy transitions
- trigger archive jobs before destructive steps

### Component B Archive Worker

Responsibilities:

- fetch full session data from OpenCode
- write raw archive files
- update archive tables

### Component C Memory Worker

Responsibilities:

- refresh `LAST_CLASS.md`
- refresh `TEACHING_MEMORY.md`
- store memory versions

### Component D Skill Worker

Responsibilities:

- detect repeated patterns
- generate skill candidates
- update skill status

### Component E Injection Resolver

Responsibilities:

- decide which memory and skills to inject into a new sandbox

## 11.2 Recommended Execution Model

Use asynchronous jobs rather than performing the full pipeline inline inside HTTP requests.

Minimal flow:

1. request or idle watcher triggers archive job creation
2. archive worker persists raw archive
3. memory worker updates teaching memory
4. skill worker creates or refreshes candidates
5. lifecycle manager continues with pause or destroy once minimum safety conditions are met

## 12. API and UI Additions

## 12.1 Backend API Suggestions

### Student/Teacher APIs

- `GET /api/users/{id}/archives`
- `GET /api/users/{id}/memories`
- `GET /api/users/{id}/skills`
- `POST /api/archives/{id}/retry`
- `POST /api/skills/{id}/approve`
- `POST /api/skills/{id}/reject`

### Internal APIs

- archive worker enqueue endpoint or internal job creation function
- memory refresh internal task
- skill extraction internal task

## 12.2 UI Suggestions

Add views or tabs for:

- student archive history
- current teaching memory
- current last-class handoff
- skill candidates and status
- archive or memory failures

## 13. Recommended Code Changes

## 13.1 Existing Files to Extend

| File | Change |
|------|--------|
| `cmd/serve.go` | keep idle watcher, extend to enqueue archive jobs and support two-stage idle policy |
| `internal/server/server.go` | extend sandbox lifecycle APIs and add archive/memory/skill endpoints |
| `internal/server/memory_archive.go` | split lightweight archive logic into raw archive + derived memory stages |
| `internal/process/persistence.go` | add new persistent paths for archive and skill files |
| `internal/server/quota.go` | add student-level quota support if required by product model |
| `internal/db/*` | add archive, memory, skill, and job tables plus CRUD |

## 13.2 New Files or Packages Recommended

| File or package | Purpose |
|-----------------|---------|
| `internal/server/archive_jobs.go` | enqueue and manage archive jobs |
| `internal/server/memory_jobs.go` | memory refresh orchestration |
| `internal/server/skill_jobs.go` | skill extraction orchestration |
| `internal/db/session_archives.go` | archive records CRUD |
| `internal/db/student_memories.go` | memory records CRUD |
| `internal/db/skill_candidates.go` | skill candidate CRUD |
| `internal/db/archive_jobs.go` | job tracking CRUD |
| `internal/db/migrations/*` | schema support for the above |

## 14. Rollout Plan

## Phase 1 Foundation

- formalize student-scoped archive and memory model
- persist full transcript archive
- keep current file-based injection mechanism
- add archive job status tracking

Exit criteria:

- raw archive survives sandbox destroy
- teaching memory survives multiple sessions
- new sandbox receives prior memory automatically

## Phase 2 Lifecycle Upgrade

- implement two-stage idle policy
- add cold-destroy retention logic
- add retryable archive and memory jobs

Exit criteria:

- system safely pauses then destroys idle sandboxes
- no raw archive loss during destructive cleanup

## Phase 3 Skill Candidate Pipeline

- generate skill candidates from archives
- add teacher/admin review flow
- store approved skills separately

Exit criteria:

- repeated patterns produce reviewable skill candidates
- approved skills are visible and versioned

## Phase 4 Smart Injection

- inject approved skills into new sandboxes
- introduce relevance-based selection

Exit criteria:

- future sandboxes receive compact, relevant context rather than full prompt bloat

## 15. Risks and Tradeoffs

### Risk 1 Prompt Bloat

If all memory, archives, and skills are injected directly, startup context becomes noisy.

Mitigation:

- keep injected memory compact
- inject only approved skills
- adopt retrieval later

### Risk 2 Archive Loss During Destroy

If runtime is destroyed before archive is durable, student continuity breaks.

Mitigation:

- raw archive first
- explicit job status
- destructive cleanup only after minimum archive success

### Risk 3 Incorrect Skill Extraction

Automatically extracted skills may overfit one session.

Mitigation:

- require repeated evidence
- keep review gate in early phases

### Risk 4 Scope Confusion

Student-level memory and workspace-level memory can conflict.

Mitigation:

- keep scope fields explicit in storage and APIs

## 16. Recommended Initial Decisions

To reduce implementation ambiguity, this design recommends:

- map the teaching product primarily around one student account with clear user-scoped memory
- keep workspaces as course or project boundaries
- start with two-stage idle policy instead of immediate destroy
- keep full archives even when summary generation succeeds
- treat skill extraction as candidate generation first, not direct automation

## 17. Summary

The current codebase already contains the seed of the final system: archive hooks, user-scoped persistence, and memory injection. The correct next step is not to replace those parts, but to formalize them into a durable archive pipeline, a scoped memory model, and a safe skill extraction workflow that supports real teaching continuity at cloud scale.
