## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).

## Reglas del proyecto (Winap-Mejorado)
- MANDATORY (regla del usuario): despues de CADA cambio al proyecto actualizar el grafo antes de terminar el turno: `graphify update .` para codigo; `/graphify . --update` cuando cambian documentos .md.
- Todo es local: no hacer git commit ni push salvo que el usuario lo pida.
- Proyecto nuevo, hecho desde cero. winamp-tidal y Rockola (en D:\Personales\Desarrollos) son solo material de consulta para copiar piezas.
- Spec: docs/superpowers/specs/2026-12-07-winap-mejorado-design.md. Planes de las fases 1-6: docs/superpowers/plans/.
