# AI Decision Engine Architecture

## Product Goal

Turn raw rental listings into decision support:

- explain tradeoffs clearly
- rank listings against user preferences
- surface risks before offline viewing
- produce a confident shortlist instead of a flat list

The AI layer should help with decisions, not replace the user's judgment.

## Product Capability Ladder

### Phase 1: Interpreted Listings

Current or near-current capability:

- generate short summaries for each listing
- explain pros and cons from structured fields
- keep deterministic fallback behavior when remote AI is unavailable

### Phase 2: Decision Support

Planned next layer:

- compare multiple listings side by side
- produce recommendation reasons tied to the user's stated needs
- explain why one listing outranks another
- generate shortlist and watchlist suggestions

### Phase 3: Conversational Guidance

Future assistant layer:

- answer questions like "which one is better for two people with a lower upfront budget?"
- justify answers with structured evidence
- suggest what to verify during viewing
- remember user preference signals across sessions

## Non-Goals

- autonomous leasing decisions
- opaque scoring without traceable evidence
- free-form chat that is disconnected from structured listing data
- provider-specific logic leaking into UI or domain code

## Architectural Principles

- domain-first: structured listing and preference data remain the source of truth
- provider-agnostic: model vendor code stays behind a gateway
- deterministic fallback: the product still works without remote inference
- evidence-based outputs: every recommendation should be attributable to data
- evaluation-ready: prompts, outputs, and ranking behavior must be measurable

## Proposed Runtime Architecture

```text
UI / API routes
  -> decision application layer
    -> retrieval + feature assembly
      -> scoring + ranking services
      -> AI generation services
        -> provider gateway
    -> explanation formatter
  -> repository layer
```

## Proposed Code Boundaries

```text
lib/
  ai/
    contracts.ts          # shared interfaces for AI tasks and outputs
    prompts/              # prompt builders and system instructions
    providers/            # OpenAI or future provider adapters
    evaluators/           # offline evaluation and scoring helpers
  decision/
    feature-extraction.ts # convert listings + preferences into model features
    ranker.ts             # combine rule score + learned/user score + AI reasoning
    shortlist.ts          # shortlist/watchlist generation
  domain/
    listings.ts
    preferences.ts
    scoring.ts
  server/
    listings.ts
    user-preferences.ts   # future persistence adapter
```

## Core Data Contracts

The system should converge on four output types:

- listing interpretation
- listing comparison
- shortlist recommendation
- viewing checklist / risk verification

Each output must include:

- a human-readable summary
- structured reasons
- evidence references
- confidence or certainty metadata

## Decision Flow

### 1. Assemble evidence

Input sources:

- normalized listing fields
- derived metrics like price per square meter
- deterministic score breakdown
- user preferences and reactions
- optional region or map context

### 2. Build decision features

Examples:

- budget fit
- upfront cash pressure
- commute / area preference fit
- space adequacy
- floor and elevator friction
- listing risk severity

### 3. Rank

Final rank should not be LLM-only.

Recommended formula:

- deterministic base score
- preference-adjusted score
- AI explanation layer
- optional learning-to-rank later

### 4. Explain

The explanation layer should:

- justify the recommendation in plain language
- mention concrete tradeoffs
- highlight missing information that needs in-person verification

## API Surface To Add Later

- `POST /api/ai/interpret-listing`
- `POST /api/ai/compare-listings`
- `POST /api/ai/recommend-shortlist`
- `POST /api/ai/viewing-checklist`

All of them should accept structured payloads, not raw prompt text from clients.

## Persistence Strategy

Short-term:

- generate on demand
- cache interpretation by listing ID + model version + feature hash

Mid-term:

- persist user preference profile
- persist shortlist generation records
- persist explanation artifacts for analysis

## Prompt and Model Management

- keep prompt builders in code, versioned with the repo
- version every AI output contract
- stamp outputs with `model`, `promptVersion`, `generatedAt`
- separate system prompt from task prompt from output schema

## Evaluation Plan

Track these before broad rollout:

- explanation quality
- factual grounding against listing fields
- rank consistency for repeated inputs
- regression rate after prompt/model changes
- latency and cost per task

## Safety and Trust

- do not fabricate unavailable facts about neighborhood, commute, landlord, or policy
- explicitly mark uncertainty when evidence is incomplete
- never hide high-risk flags just because a listing scores well
- preserve deterministic fallback for core UX

## Suggested Delivery Order

1. formalize AI contracts and prompt versions
2. isolate provider access behind `lib/ai/providers`
3. add compare and shortlist tasks
4. add preference-aware recommendation service
5. add evaluation fixtures and snapshot tests
6. add conversational assistant only after the structured decision layer is stable
