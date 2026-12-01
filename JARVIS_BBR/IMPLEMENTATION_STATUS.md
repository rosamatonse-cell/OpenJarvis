# JARVIS BBR — implementation status

Updated: 2026-12-01

## Project identity
- Product: JARVIS BBR
- Creator identity: Liédson Bbr
- Foundation: OpenJarvis (Apache-2.0; preserve upstream license and notices)
- Independent from GESTOR AI.
- Working branch: `jarvis-bbr`.

## Current workspaces
- OpenJarvis foundation and persona preset: this repository, branch `jarvis-bbr`.
- Lovable UI prototype: https://lovable.dev/projects/291c8bc6-3223-4b93-8377-bdf60abd101d
- Lovable preview: https://id-preview--291c8bc6-3223-4b93-8377-bdf60abd101d.lovable.app
- Replit app creation started: https://replit.com/@rosamatonse/KeyPhysicalProcess

## Lovable prototype scope
The prototype includes Dashboard, Conversa, Avatar, Memória, Ferramentas, Tarefas, and Configurações. Local browser storage is used for preferences, memory, and tasks. Calculator and basic local file metadata inspection are available. Demo replies are explicitly labelled. AI inference, speech, web search, cloud sync, email, messaging, and calendar are not configured. External actions show a confirmation preview and are not sent.

Lovable project status at last check: scaffold completed, latest agent turn finished, but project is marked `needs_attention` because the workspace ran out of credits. Do not represent this as a fully integrated production app.

## Replit prototype
A new Replit app was requested with the same lightweight, Portuguese-first scope. Its creation phase was `creating` when initiated. The app must not be described as ready until Replit exposes a running preview.

## Device and safety constraints
- Target: low-memory Android phone (3 GB RAM); keep UI lightweight and mobile-first.
- Do not assume local model inference can run on the phone.
- Never commit API keys, passwords, or access tokens.
- All external actions require explicit user confirmation.
- Do not claim integrations work until configured and tested.
