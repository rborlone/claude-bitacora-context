# Bitácora

Memoria persistente entre sesiones para [Claude Code](https://claude.com/claude-code).

Claude Code compacta la conversación cuando se llena el contexto, y en ese resumen se pierde detalle. Bitácora
guarda cada conversación y las memorias importantes (decisiones, hechos, preferencias) en una base SQLite local
con búsqueda de texto completo. Así Claude puede recuperar lo que salió del contexto, también en sesiones futuras.

También indexa documentación en markdown (wikis, docs, ADRs), de modo que una sola búsqueda cubre memorias,
conversaciones y documentos.

- **Sin dependencias:** usa `node:sqlite`, que viene con Node. No hay `npm install`.
- **Local o en la nube, por proyecto:** por defecto todo queda en `~/.bitacora/bitacora.db` y nada sale de tu máquina.
  Si quieres la misma bitácora en varias máquinas, puedes poner proyectos en tu propia cuenta de Cloudflare (Workers + D1, gratis).
- **Filtra secretos:** antes de guardar, reemplaza tokens, claves y contraseñas reconocibles por `[SECRETO:tipo]`.
- **Rápida:** 70 MB de transcripts quedan en una base de ~3 MB; una wiki de 30 páginas se indexa en ~0,1 s y una búsqueda tarda milisegundos.
- **Un proyecto = un repo git:** las memorias se separan por el remote del repositorio (`github.com/usuario/repo`), igual en
  todas las máquinas, subcarpetas y worktrees. Si el repo no tiene remote, se usa su carpeta raíz, relativa al home
  (`~/Proyectos/x`), así que coincide en macOS y Linux.

## Requisitos

- Claude Code
- Node.js ≥ 22.13 (en el `PATH`)

## Instalación

Dentro de Claude Code:

```
/plugin marketplace add rborlone/claude-bitacora-context
/plugin install bitacora@bitacora-context
```

Reinicia Claude Code. Al iniciar cada sesión, Bitácora importa en segundo plano los transcripts que cambiaron; la primera vez, todo tu historial de conversaciones
(`~/.claude/projects`), así que las sesiones anteriores también quedan disponibles para buscar.

Para actualizar: `/plugin update bitacora@bitacora-context` y reinicia Claude Code. Si usas el [modo nube](#modo-nube-varias-máquinas),
actualiza también el Worker **antes** que las máquinas, desde una copia al día de este repo: `npm run configurar` (reusa la
base D1 y el token, solo vuelve a desplegar). Una versión nueva del plugin puede usar operaciones que el Worker anterior no tiene.

Para desinstalar: `/plugin uninstall bitacora@bitacora-context`. La base en `~/.bitacora/` no se borra; elimínala a mano si quieres.

## Uso

Casi todo es automático:

| Cuándo | Qué pasa |
|---|---|
| Inicias, reanudas o compactas una sesión | Claude recibe las memorias recientes del proyecto |
| Claude termina cada respuesta | Los mensajes nuevos se guardan en la base |
| Inicias una sesión | Se reindexa en segundo plano la documentación que cambió |
| Antes de compactar y al cerrar la sesión | Se guarda todo lo pendiente |

Y le hablas a Claude en lenguaje normal:

- *"Busca en la bitácora qué decidimos sobre el merge de PDFs"*
- *"Recuerda que los deploys a preprod son solo los jueves"*
- *"¿Qué memorias tienes de este proyecto?"*
- *"Busca en todos los proyectos cómo configuramos Serilog"*
- *"Olvida la memoria #12, ya no aplica"*
- *"Indexa la wiki que está en ~/Proyectos/DRP/drp-wiki"*
- *"Pon este proyecto en la nube"* · *"…en la nube sin filtrar secretos"* · *"¿Qué proyectos están en la nube?"*
- *"¿Qué dice la wiki sobre el RTO de la base de datos?"*

### Herramientas MCP

| Herramienta | Qué hace |
|---|---|
| `bitacora_guardar` | Guarda una memoria: `hecho`, `decision`, `tarea`, `nota`, `resumen` o `preferencia` |
| `bitacora_buscar` | Busca en las memorias, el historial de conversaciones y la documentación indexada. Ignora tildes, mayúsculas y palabras vacías ("de", "la", "the"…) |
| `bitacora_indexar` | Indexa una carpeta o archivo de markdown y lo registra como fuente. Sin ruta, reindexa y lista las fuentes; con `quitar: true`, la quita |
| `bitacora_recientes` | Lista las memorias más recientes del proyecto |
| `bitacora_olvidar` | Borra una memoria por id (las de la nube tienen ids como `n12`) |
| `bitacora_modo` | Muestra o cambia si un proyecto vive en local o en la nube, y si se filtran sus secretos |

Las memorias y el historial se filtran por el proyecto actual; con `proyecto: "*"` abarcan todos. La documentación
no se filtra por proyecto, porque una wiki suele servir a varios repos: cada resultado indica de qué fuente viene.

### Consultas directas

```sh
sqlite3 ~/.bitacora/bitacora.db "SELECT d.id, d.tipo, d.texto FROM memorias_fts JOIN memorias_datos d ON d.id = memorias_fts.rowid
  WHERE memorias_fts MATCH 'contrato' ORDER BY bm25(memorias_fts)"
```

## Modo nube (varias máquinas)

Cada proyecto vive en **local** (solo en esta máquina) o en la **nube**: un Worker de Cloudflare con una base D1 en tu
propia cuenta, que comparten todas tus máquinas. El plan gratuito alcanza de sobra (5 GB, 5 millones de filas leídas y
100 mil escritas al día).

**Configurar la nube** (una vez por cuenta; en cada máquina adicional, basta repetir el último paso):

```sh
cd nube && npm install && npx wrangler login   # abre el navegador para iniciar sesión en Cloudflare
cd .. && npm run configurar                    # crea la base D1, despliega el Worker y escribe ~/.bitacora/config.json
```

`configurar` genera un token aleatorio, lo guarda como secreto del Worker y en `~/.bitacora/config.json` (permisos 600),
y nunca lo imprime. Para otra máquina, copia ese archivo (o define `BITACORA_URL` y `BITACORA_TOKEN`). Volver a ejecutarlo es
seguro: reusa la base y el token, y sirve para desplegar el Worker de una versión nueva.

**Para tener todo en la nube**, pon `"modo": "nube"` en el `config.json` de cada máquina: los proyectos nuevos se guardan
directo en la nube y, al iniciar la siguiente sesión, se sube lo que cada máquina tenía solo en local.

**Elegir el modo de un proyecto** se hace en lenguaje normal (*"pon este proyecto en la nube"*): al cambiarlo, sus
memorias e historial se mueven al nuevo lugar. La decisión queda en la nube, así que todas las máquinas la respetan, y lo
que una máquina haya guardado en local antes de enterarse se sube solo al iniciar la siguiente sesión.

Qué decide el modo y el filtro de un proyecto, de mayor a menor prioridad:

1. Un `.bitacora.json` en la raíz del repo, p. ej. `{ "modo": "local" }` para que un repo de cliente nunca suba nada.
   Admite `"modo"` y `"filtrar_secretos"`.
2. El registro de proyectos: los de la nube se guardan en D1 (y se copian a `~/.bitacora/proyectos.json`); los ajustes de
   los locales quedan solo en ese archivo.
3. El modo por defecto de `~/.bitacora/config.json`:

```json
{ "modo": "local", "historial": "nube", "url": "https://bitacora.<tu-cuenta>.workers.dev", "token": "…" }
```

- `modo`: dónde viven los proyectos sin modo propio (`local` por defecto). Con `"nube"`, al iniciar cada sesión se suben
  y registran en la nube también los proyectos que tenían datos solo en local (salvo los que fijan `"local"`).
- `historial`: con `"local"`, las conversaciones quedan siempre en cada máquina y a la nube suben solo las memorias.

La documentación indexada es siempre local: cada máquina indexa sus propias copias de las wikis.

Cada llamada a la nube espera hasta 15 s y se reintenta una vez si falla la red; los hooks esperan 7 s sin reintentar,
para no pasar el límite de 10 s de Claude Code (lo que no alcancen a subir se sube en la siguiente importación).

Al actualizar desde v0.4.0, la primera importación renombra los proyectos que estaban guardados con la ruta completa
(`/Users/yo/x`, `/home/yo/x`) a `~/x`, en local y en la nube, y junta los que eran el mismo proyecto en otra máquina.

Sin conexión, las búsquedas avisan y siguen con lo local (documentación incluida), y el historial se sube en la siguiente
importación: las claves únicas evitan duplicados al reintentar.

## Secretos

Antes de guardar una memoria o un mensaje, Bitácora reemplaza por `[SECRETO:tipo]` lo que reconoce: claves privadas,
tokens de GitHub, Anthropic, OpenAI, AWS y Slack, JWT, `Bearer …`, credenciales en URLs (`https://usuario:clave@…`) y
pares como `password=`, `pwd=`, `secret=`, `api_key=` o `token=` (también dentro de connection strings). No toca
referencias como `process.env.TOKEN` o `${DB_PASS}`.

- Funciona por patrones: una contraseña suelta en una frase (*"la clave es Perro2024"*) no se detecta.
- Se puede desactivar por proyecto, solo pidiéndolo explícitamente: *"pon este proyecto en la nube sin filtrar secretos"*.
- `npm run limpiar-secretos` aplica el filtro a lo que ya estaba en la base local (`-- --simular` para solo contar).
- El token de la nube nunca se muestra a Claude. Para que tampoco pueda leer el archivo, agrega a `~/.claude/settings.json`:
  `"permissions": { "deny": ["Read(~/.bitacora/config.json)"] }`.

## Qué se guarda

- **Memorias:** lo que Claude guarda explícitamente con `bitacora_guardar`.
- **Historial:** los mensajes de texto del usuario y de Claude, más una línea por cada herramienta usada
  (por ejemplo `[Bash] Listar tablas`). No se guarda el razonamiento interno ni la salida de las herramientas.
- **Documentación:** los `.md` de las fuentes registradas, divididos por sección (`#`, `##`, `###`), con un título
  del tipo `Carpeta / Página › Sección`. Se omiten las carpetas ocultas (`.git`, `.attachments`) y `node_modules`.
  Los nombres de archivo de las wikis de Azure DevOps (`Mi-Página%2D1.md`) se convierten en títulos legibles.

  Bitácora lee la carpeta tal como está en disco: para una wiki clonada con git, haz `git pull` para traer cambios.

> El historial incluye lo que escribes en las conversaciones. El filtro de secretos atrapa los formatos conocidos, pero
> no todos: trata la base (y la nube) como tratas `~/.claude/projects`.

La ruta de la base se puede cambiar con la variable de entorno `BITACORA_DB` (la configuración y el registro de proyectos
quedan en la misma carpeta).

## Estructura

| Archivo | Qué hace |
|---|---|
| `.claude-plugin/plugin.json` | Manifiesto del plugin; registra el servidor MCP |
| `.claude-plugin/marketplace.json` | Permite instalar el repo con `/plugin marketplace add` |
| `hooks/hooks.json` | Registra los hooks `SessionStart`, `Stop`, `PreCompact` y `SessionEnd` |
| `server.js` | Servidor MCP (stdio, JSON-RPC), sin SDK |
| `hooks/inicio-sesion.js` | Inyecta las memorias recientes e importa en segundo plano lo que cambió |
| `hooks/guardar-transcript.js` | Copia los mensajes nuevos de la sesión al almacén |
| `almacen.js` | Decide por proyecto si se usa la base local o la nube, y aplica el filtro de secretos |
| `motor.js` | Esquema y operaciones de memorias e historial, comunes a SQLite local y a D1 |
| `db.js` | Base local: apertura, migraciones y búsqueda en la documentación |
| `nube.js`, `nube/` | Cliente HTTP y Worker de Cloudflare (`worker.js`, `wrangler.toml`) |
| `proyecto.js` | Identidad del proyecto: el remote de git o, sin remote, la carpeta relativa al home (`~/…`) |
| `secretos.js` | Filtro de secretos |
| `transcript.js` | Importación incremental de los transcripts |
| `documentos.js` | Troceo por sección e indexado incremental de markdown |
| `importar-historial.js` | Importa los transcripts, sincroniza el registro de la nube y reindexa la documentación |
| `configurar.js`, `limpiar-secretos.js` | Configuración de la nube y limpieza de la base local |

## Desarrollo

```sh
npm test                         # pruebas (base en memoria, Worker real sobre un D1 simulado y servidor MCP real)
claude --plugin-dir .            # probar el plugin local sin instalarlo
claude plugin validate .         # validar los manifiestos
npm run importar-historial       # importar a mano lo que cambió (agrega -- --todo para revisar todo)
```

## Versiones

- **0.4.1**: los proyectos sin remote se identifican relativos al home (`~/Proyectos/x`), iguales en macOS y Linux; al
  actualizar se renombran y se juntan solos los guardados con la ruta completa (requiere desplegar el Worker de nuevo). Con
  `"modo": "nube"` se sube automáticamente lo que estaba solo en local. La nube espera 15 s y reintenta una vez si falla la
  red. Arreglo: en bases que venían de v0.3 no se registraba el avance de los transcripts nuevos y cada sesión los releía enteros.
- **0.4.0**: modo nube por proyecto (Cloudflare Workers + D1) y filtro de secretos.
- **0.3.0**: indexado de documentación en markdown.

## Ideas para más adelante

- Página web en el Worker para revisar los proyectos, buscar y leer las conversaciones (protegida con Cloudflare Access)

- Búsqueda semántica con embeddings locales (Ollama) y la extensión `sqlite-vec`
- Resumen automático de cada sesión al compactar
- Compartir proyectos de la nube con un equipo (un token por persona)
- Memoria compartida entre varios agentes (PO, DBA, arquitecto…)
- Filtrar la documentación por ámbito (por ejemplo, solo las wikis de un cliente)
