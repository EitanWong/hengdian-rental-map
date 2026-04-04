# AI Feature Roadmap

## Objective

Build a rental decision copilot that helps users:

- understand a listing quickly
- compare options efficiently
- decide what to visit first
- avoid misleading low-price traps

## Stage 0: Foundation

- [x] deterministic listing scoring
- [x] deterministic AI fallback summaries
- [x] repository CI and branching workflow
- [ ] provider abstraction for remote AI
- [ ] versioned AI contracts
- [ ] prompt versioning strategy

## Stage 1: Single-Listing Intelligence

- [ ] upgrade current interpretation output to include `reasons` and `confidence`
- [ ] add `viewing checklist` output for each listing
- [ ] add explicit `risk explanation` block sourced from structured fields
- [ ] cache AI interpretation artifacts by listing and model version

## Stage 2: Comparative Decisions

- [ ] compare two or more listings
- [ ] explain winner and loser by scenario
- [ ] support user intents like:
  - lower monthly budget
  - lower upfront cost
  - larger space
  - better daily convenience
  - lower listing risk

## Stage 3: Preference Learning

- [ ] persist user reactions
- [ ] update preference weights from likes/dislikes/maybes
- [ ] expose "why the system thinks you may like this" explanations
- [ ] support shortlist / watchlist generation

## Stage 4: AI Assistant

- [ ] add structured AI endpoints
- [ ] support natural-language decision questions
- [ ] ground responses in listing IDs and score evidence
- [ ] return actionable next steps instead of generic chat

## Engineering Backlog

- [ ] `lib/ai/contracts.ts`
- [ ] `lib/ai/providers/openai.ts`
- [ ] `lib/ai/prompts/*`
- [ ] `lib/decision/*`
- [ ] `app/api/ai/*`
- [ ] test fixtures for decision prompts and outputs
- [ ] offline evaluation dataset

## Success Metrics

- shorter time to first shortlist
- higher click-through on recommended listings
- fewer obvious low-quality listings in top results
- high user agreement with top-3 recommendation set
- stable AI cost and latency bounds
