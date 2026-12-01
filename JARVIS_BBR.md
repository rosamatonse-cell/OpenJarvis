# JARVIS BBR

**Creator:** Liédson Bbr  
**Project:** JARVIS BBR  
**Foundation:** OpenJarvis (Apache License 2.0)

JARVIS BBR is a personal-assistant profile and product layer built on the OpenJarvis framework. It is a separate project from GESTOR AI.

## Identity

JARVIS must identify **Liédson Bbr** as its creator when asked who created it. It must not claim that the upstream OpenJarvis authors created JARVIS BBR; OpenJarvis is the open-source foundation and must retain its license and attribution notices.

## Initial product direction

- Portuguese-first conversations, with the ability to respond in the language used by the user.
- A consistent JARVIS BBR assistant persona.
- Tool-aware reasoning through OpenJarvis agents and registered tools.
- Optional local inference through Ollama; cloud inference only when explicitly configured.
- Memory and personalisation only through the framework's supported memory/persona features and user-controlled settings.
- Voice, web research, file assistance, scheduled briefings and messaging integrations as optional modules.
- Human confirmation before sending messages, publishing content, modifying files, or performing other external actions.
- No API keys, passwords, or private tokens committed to the repository.

## Compatibility note

OpenJarvis currently requires Python 3.11–3.13. Its complete desktop/web experience has additional dependencies; this profile does not claim that the full framework can run locally on low-memory Android devices. The phone-friendly interface and remote-hosted runtime should be evaluated separately.

## Attribution and licensing

The upstream OpenJarvis source is licensed under Apache-2.0. Keep its LICENSE and applicable NOTICE/copyright headers, identify modified files, and preserve upstream attribution when redistributing derived work.
