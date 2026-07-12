# Teaching Sandbox Platform Requirements

**Date**: 2026-04-15  
**Status**: Draft  
**Audience**: Product, backend, frontend, platform, AI workflow teams

## 1. Background

`agentserver` already provides the core base for a browser-based coding agent platform:

- multi-tenant workspaces
- per-sandbox isolated containers
- idle auto-pause
- persistent workspace drive
- OpenCode sandbox startup and browser access
- lightweight memory archive before pause/delete
- injection of `TEACHING_MEMORY.md` and `LAST_CLASS.md` into new OpenCode sandboxes

The next stage is to evolve the system into a cloud-hosted teaching platform:

- each student has an account
- each student can create multiple OpenCode sandboxes
- idle sandboxes are archived and eventually destroyed
- conversation history becomes reusable knowledge
- long-term memory is injected into new sandboxes
- repeated patterns are distilled into reusable skills

## 2. Product Vision

Build a cloud teaching system where each student can continuously learn through disposable coding sandboxes, while the platform preserves progress, recalls important context, and improves future assistance through memory and skill extraction.

## 3. Goals

### 3.1 Primary Goals

- Support cloud deployment for a real teaching environment.
- Support one account per student with isolated data and quotas.
- Allow each student to create and use multiple OpenCode sandboxes.
- Archive work before sandbox destruction so learning progress is not lost.
- Preserve both full history and distilled memory.
- Inject useful memory into future sandboxes to support continuity.
- Extract reusable skills from repeated sessions.

### 3.2 Secondary Goals

- Give teachers and admins visibility into student progress.
- Reduce repeated explanation cost across sessions.
- Keep runtime cost under control by reclaiming idle compute.

## 4. Non-Goals

- Replacing OpenCode itself.
- Replacing all LMS capabilities such as assignments, grading, or attendance.
- Fully autonomous skill publishing without review in the first phase.
- Cross-student memory sharing in the first phase.

## 5. Roles

### 5.1 Student

- logs into the platform
- creates and uses one or more OpenCode sandboxes
- resumes learning from prior context

### 5.2 Teacher

- reviews student progress and archived outputs
- inspects long-term memory and skill candidates
- optionally approves or edits important memory/skills

### 5.3 Admin

- deploys and operates the platform
- manages quotas, compute policy, retention policy, and observability

## 6. Core Scenarios

### 6.1 Student Continuous Learning

1. Student logs into the platform.
2. Student creates a new OpenCode sandbox.
3. Student chats, edits code, runs commands, and makes progress.
4. Sandbox becomes idle.
5. System archives the session, extracts memory, and destroys the sandbox.
6. Student later creates a new sandbox.
7. System injects prior memory and relevant knowledge.
8. Student continues with minimal context loss.

### 6.2 Multiple Sandboxes Per Student

1. Student has one account.
2. Student opens several sandboxes for different tasks or projects.
3. Each sandbox remains isolated at runtime.
4. All archives and memory still roll up to the same student scope, with course/workspace boundaries.

### 6.3 Teacher Review

1. Teacher views a student's recent archives.
2. Teacher reviews current `TEACHING_MEMORY.md`.
3. Teacher reviews generated skill candidates.
4. Teacher approves or edits a skill for future reuse.

## 7. Functional Requirements

### FR-1 Cloud Deployment

- The system must support deployment on cloud servers.
- The system should support a production-grade multi-tenant deployment mode.
- The system should support at least one low-cost deployment mode for pilot classes.
- The deployment must include persistent database and persistent user storage.

### FR-2 Student Account Model

- Each student must have an account.
- Student identity must be bound to all sandboxes, archives, memories, and skills.
- Student data must be isolated from other students by default.

### FR-3 Sandbox Management

- A student can create multiple OpenCode sandboxes.
- Sandboxes must support isolated runtime environments.
- Sandboxes must support create, list, open, pause, resume, and delete semantics.
- The system must enforce per-student or per-workspace quota limits.

### FR-4 Idle Lifecycle Policy

- The system must detect sandbox idle state.
- The system must archive necessary context before destructive cleanup.
- The system must support eventual destruction of idle sandboxes to reclaim resources.
- The system should support a two-stage policy:
  short idle -> pause
  long idle -> archive and destroy

### FR-5 Full Session Archival

- The system must support storing full conversation history for each sandbox session.
- The system should archive important session metadata, including timestamps, project path, model, and sandbox identifiers.
- The system should archive enough context to reconstruct what happened in a session.
- Archives must be queryable by student, workspace, sandbox, and time range.

### FR-6 Long-Term Memory

- The system must extract stable long-term memory from archived sessions.
- The system must maintain a student-facing or agent-facing memory document similar to `Claude.md`.
- The memory should prefer durable facts over transient details.
- The memory must survive sandbox destruction.

### FR-7 Memory Injection

- When a new OpenCode sandbox is created for a student, the system must inject relevant long-term memory.
- The system should also inject the most recent handoff or class summary.
- The system should support future extension to selective retrieval instead of only static file injection.

### FR-8 Skill Extraction

- The system should detect repeated patterns from archived sessions.
- The system should produce skill candidates from repeated patterns.
- Skill candidates should be reviewable before they become active injected skills in the first implementation phase.
- The system must support storing skills separately from raw memory.

### FR-9 Teacher/Admin Visibility

- Teachers and admins should be able to view sandbox status, archive status, and memory generation status.
- Teachers should be able to inspect memory and skill outputs for a student.
- Admins should be able to inspect system health, storage usage, and job failures.

### FR-10 Security and Isolation

- Student data must not leak across accounts.
- Runtime containers must remain isolated.
- API keys and upstream provider credentials must remain server-managed where possible.
- Memory and archive access must follow workspace or role permissions.

## 8. Data Scope Requirements

The system must distinguish at least the following scopes:

- student scope: long-term learning profile and durable patterns
- workspace or course scope: course progress and project context
- sandbox scope: runtime state and session-local context
- session scope: full transcript and event log

## 9. Non-Functional Requirements

### NFR-1 Reliability

- Archive must complete before destructive sandbox cleanup.
- Failure in memory extraction must not silently discard full archive data.
- The system should support retries for archive and summarization jobs.

### NFR-2 Cost Control

- Idle compute resources should be reclaimed automatically.
- Long-term storage should be cheaper than live compute.
- Expensive summarization or skill extraction should run asynchronously.

### NFR-3 Performance

- Sandbox creation should stay fast enough for interactive teaching use.
- Archive generation should not block the UI longer than necessary.
- Memory injection should not noticeably slow down sandbox startup.

### NFR-4 Operability

- The system should expose logs, metrics, and failure states for archive and memory jobs.
- Admins should be able to re-run failed archive or memory tasks.

### NFR-5 Extensibility

- The design should support future retrieval augmentation, richer memory search, and cross-session recommendations.
- The design should support future skill review workflows and publishing workflows.

## 10. Recommended Scope Boundaries

### Phase 1 MVP

- cloud deployment
- student account isolation
- multiple sandboxes per student
- full transcript archival
- long-term memory extraction
- memory injection into new sandboxes
- two-stage idle policy

### Phase 2

- skill candidate extraction
- teacher review UI
- archive search and filtering
- re-run archive and summarization jobs

### Phase 3

- approved skill injection
- retrieval-based memory selection
- advanced analytics and teaching dashboards

## 11. Acceptance Criteria

### AC-1 Student Continuity

- A student can create a sandbox, use it, let it become idle, and later start a new sandbox with previous memory automatically injected.

### AC-2 Multi-Sandbox Support

- One student account can own multiple OpenCode sandboxes without context collision.

### AC-3 Archive Durability

- After sandbox destruction, the student's session transcript and summary remain available in persistent storage.

### AC-4 Memory Durability

- After multiple sessions, the student's long-term memory document continues to accumulate stable learning context.

### AC-5 Operational Safety

- If summarization fails, the raw archive still exists and the failure is visible for retry.

### AC-6 Skill Pipeline Readiness

- The system can generate skill candidates from archived sessions even if skill auto-injection is not enabled yet.

## 12. Open Questions

- Should the primary quota boundary be per student or per workspace?
- Should a student map to exactly one workspace in the teaching product, or can one student belong to multiple courses/workspaces?
- What retention period should apply to raw transcripts?
- Should teacher-edited memory override generated memory, or be merged with higher priority?
- When skill candidates are generated, who approves them: teacher, admin, or system?

## 13. Summary

The target product is not only a sandbox hosting system. It is a teaching continuity system built on disposable compute, durable archives, persistent memory, and eventually reusable skills. The implementation should therefore treat sandbox runtime, archives, memory, and skill extraction as separate but connected layers.
