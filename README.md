# Bitácora

Memoria persistente, notas en markdown y tablas CSV para [Claude Code](https://claude.com/claude-code).

Claude Code olvida: al llenarse el contexto resume la conversación y pierde detalle, y cada sesión nueva parte de cero. Bitácora guarda lo
importante y lo deja a mano, para Claude y para ti:

| | Qué es | Dónde se ve |
|---|---|---|
| **Memorias** | Decisiones, hechos, tareas y preferencias que Claude guarda | Con Claude y, si usas la nube, en el navegador |
| **Conversaciones** | El historial de tus sesiones, incluso lo que ya se compactó | Buscando con Claude |
| **Documentación** | Wikis, ADRs y otros `.md` que tú indicas | Buscando con Claude |
| **Notas** | Tu propia wiki en markdown y tablas CSV, por proyectos, al estilo de Obsidian | En el navegador, con Claude y, si quieres, en tus archivos |

**¿Memoria o nota?** Las memorias son cortas, las escribe Claude y le llegan solas al empezar. Las notas son documentos tuyos, que editas y puedes compartir:
Claude recibe la lista y abre las que necesita. La excepción es [`BITACORA.md`](#bitacoramd-lo-que-claude-siempre-debe-saber), que le llega completa.

Funciona en tu computador, sin cuentas ni dependencias. Si quieres, también en tu propia cuenta de Cloudflare: las mismas memorias en
todas tus máquinas, y una app en línea con tus notas y memorias, con login de Google y permisos por persona.

## Contenido

- [Primeros pasos](#primeros-pasos)
- [Memorias, conversaciones y documentación](#memorias-conversaciones-y-documentación)
- [Notas](#notas)
- [Nube: la misma bitácora en varias máquinas](#nube-la-misma-bitácora-en-varias-máquinas)
- [Notas y memorias en línea](#notas-y-memorias-en-línea)
- [Configuración](#configuración)
- [Seguridad y privacidad](#seguridad-y-privacidad)
- [Actualizar y desinstalar](#actualizar-y-desinstalar)
- [Problemas comunes](#problemas-comunes)
- [Desarrollo](#desarrollo)
- [Versiones](#versiones)

## Primeros pasos

Necesitas Claude Code y Node.js 22.13 o superior en el `PATH`. Dentro de Claude Code:

```
/plugin marketplace add rborlone/claude-bitacora-context
/plugin install bitacora@bitacora-context
```

Reinicia Claude Code. La primera vez importa en segundo plano tus conversaciones anteriores (`~/.claude/projects`), así que también se pueden buscar.

Para probarla, dile a Claude:

- *"Recuerda que los deploys a preprod son solo los jueves"*
- *"Busca en la bitácora qué decidimos sobre el merge de PDFs"*
- *"Abre mis notas"*

**¿Hasta dónde necesitas llegar?** Cada paso es opcional y se apoya en el anterior:

1. **Solo este computador:** ya está listo.
2. **Varios computadores tuyos:** configura la [nube](#nube-la-misma-bitácora-en-varias-máquinas).
3. **Notas y memorias desde cualquier navegador, o notas con más personas:** publica la [app en línea](#notas-y-memorias-en-línea).

Los comandos `npm run …` de esta guía se ejecutan desde una copia de este repo (`git clone https://github.com/rborlone/claude-bitacora-context`).
Solo hacen falta para configurar la nube y para tareas de mantención.

## Memorias, conversaciones y documentación

### Lo que pasa solo

| Cuándo | Qué pasa |
|---|---|
| Inicias, reanudas o compactas una sesión | Claude recibe las memorias del repositorio, primero las [fijadas](#fijar-y-archivar) y después las más recientes (hasta 15 en total), y, si tiene un proyecto de notas, su [BITACORA.md](#bitacoramd-lo-que-claude-siempre-debe-saber) y la lista de sus notas. En segundo plano se importan las conversaciones y la documentación que cambiaron |
| Claude termina cada respuesta | Se guardan los mensajes nuevos |
| Antes de compactar y al cerrar la sesión | Se guarda todo lo pendiente |

### Lo que puedes pedir

- *"Guarda esto en la bitácora"*. Claude elige el formato: un dato corto queda como memoria; algo extenso, como nota del proyecto, con una memoria corta
  que la nombra.
- *"Guarda lo que tienes de este proyecto"*. Si hay documentos `.md`, te dice cuántos son y pregunta si los copia completos o guarda un resumen.
- *"Fija esa memoria"* · *"Archiva las memorias de la migración, ya terminó"*
- *"¿Qué memorias tienes de este proyecto?"* · *"Olvida la memoria #12, ya no aplica"*
- *"Busca en todos los proyectos cómo configuramos Serilog"*
- *"Indexa la wiki que está en ~/Proyectos/mi-wiki"* · *"¿Qué dice la wiki sobre los respaldos?"*
- *"Pon este proyecto en la nube"* · *"¿Qué proyectos están en la nube?"*

### Fijar y archivar

Claude recibe al empezar solo 15 memorias, así que una importante pero antigua puede quedar fuera.

- **Fijar:** la recibe siempre, primero y con más detalle. Hasta 10 por repositorio, para que queden lugares para las recientes.
- **Archivar:** deja de recibirla al empezar, pero la encuentra si la busca. Sirve para lo que ya terminó y no quieres borrar.

Se le pide a Claude o se hace en la app en línea, en *Memorias*. Las dos se pueden deshacer.

### Cómo se separan los proyectos

Un proyecto es un repositorio git. Se identifica por su remote (`github.com/usuario/repo`), igual en todas las máquinas, subcarpetas y worktrees.
Sin remote, se usa su carpeta relativa al home (`~/Proyectos/x`).

Cuenta la carpeta donde abres Claude Code: si lo abres en `~/Proyectos`, lo que guarde queda ahí y no en el repositorio del que hablaban.

Las memorias y conversaciones se buscan en el proyecto actual, salvo que pidas buscar en todos. La documentación se busca siempre completa, porque
una wiki suele servir a varios repos; cada resultado indica de dónde viene.

### Qué se guarda

- **Memorias:** lo que Claude guarda explícitamente, de tipo `hecho`, `decision`, `tarea`, `nota`, `resumen` o `preferencia`.
- **Conversaciones:** tus mensajes, los de Claude y una línea por cada herramienta usada (por ejemplo `[Bash] Listar tablas`). No se guardan el
  razonamiento interno ni la salida de las herramientas.
- **Documentación:** los `.md` de las carpetas indexadas, divididos por sección. Se omiten las carpetas ocultas y `node_modules`. Los nombres de las
  wikis de Azure DevOps (`Mi-Página%2D1.md`) se convierten en títulos legibles. Se lee lo que está en el disco: si la wiki está en git, haz `git pull`.

La búsqueda es por palabras, sin distinguir tildes ni mayúsculas.

### Herramientas

Claude las elige solo; no hace falta nombrarlas.

| Herramienta | Qué hace |
|---|---|
| `bitacora_buscar` | Busca en memorias, conversaciones, documentación y notas |
| `bitacora_guardar` | Guarda una memoria |
| `bitacora_recientes` | Lista las memorias del proyecto: las fijadas y las más recientes, o las archivadas |
| `bitacora_marcar` | Fija o archiva memorias, o les quita la marca |
| `bitacora_olvidar` | Borra una memoria por su id (los de la nube son como `n12`) |
| `bitacora_indexar` | Indexa una carpeta o archivo de markdown, reindexa las fuentes o quita una |
| `bitacora_modo` | Muestra o cambia si un proyecto vive en local o en la nube, y si se filtran sus secretos |

## Notas

Una app de notas en markdown, que se usa de dos formas:

- **En línea**, desde cualquier navegador: ver [Notas y memorias en línea](#notas-y-memorias-en-línea).
- **En tu computador**, sin cuentas ni internet. Pídele a Claude *"abre mis notas"*, o usa:

```sh
npm run notas                     # abre ~/Bitacora (la crea si no existe)
npm run notas -- ~/ruta/carpeta   # abre otra carpeta de markdown
npm run notas -- --cerrar         # cierra la app
```

**En tu computador, las notas son archivos `.md` y `.csv` comunes** en `~/Bitacora`, y los puedes editar también con cualquier otro programa. Si una nota cambia en el disco
mientras la editas, la app avisa y no pisa ninguna de las dos versiones.

### Organizar y escribir

- **Proyectos:** cada carpeta de primer nivel es un proyecto, con sus carpetas y notas. Al elegir uno ves solo lo suyo. Para renombrarlo o borrarlo,
  elige "Todos los proyectos". En línea, cada uno puede mostrar también las [memorias](#memorias) de sus repositorios.
- **Enlaces:** `[[Nota]]`, `[[Nota#Sección]]`, `[[Nota|otro texto]]`, `[[Proyecto/Nota]]`, `![[imagen.png]]` y `[texto](ruta.md)`. Se autocompletan, se
  corrigen al mover o renombrar, y cada nota muestra cuáles la enlazan. Si hay varias con el mismo nombre, se prefiere la del mismo proyecto.
- **Grafo:** el botón *Grafo* muestra cada nota como un punto y cada enlace como una línea, en el proyecto elegido o en todos (un color por proyecto).
  Haz clic en un punto para abrir la nota, arrastra para mover y usa la rueda o dos dedos para acercar. Se filtra por etiqueta, y los puntos vacíos son
  notas enlazadas que todavía no existen. En línea, también muestra las [memorias](#memorias): cada rombo es una, unida a su repositorio (un cuadrado) y a las
  notas que menciona. El panel derecho muestra las notas conectadas con la que está abierta.
- **Diagramas:** un bloque de código `mermaid` se ve como diagrama (flujos, secuencias, estados, Gantt…), y uno `dbml`, como modelo de base de datos, con el
  mismo lenguaje de [dbdiagram.io](https://dbdiagram.io). Haz clic en el diagrama para ampliarlo. También se los puedes pedir a Claude:
  *"dibuja en una nota el modelo de datos de este proyecto"*.
- **Barra de formato:** al editar, arriba del texto: títulos, negrita, cursiva, listas, tareas, enlaces, tablas, diagramas y modelos de base de datos. Actúa sobre
  lo seleccionado, y volver a apretar un botón quita el formato.
- **Tablas CSV:** un archivo `.csv` se ve y se edita como una tabla. Ver [Tablas CSV](#tablas-csv).
- **Etiquetas:** `#tema` en el texto o `tags:` en el frontmatter. Al leer se ven como botones: aprieta una para buscar sus notas. El buscador acepta `#tema`.
- **Borrar** mueve la nota a `.papelera/`, dentro de la misma carpeta; en línea, queda en *Notas borradas*.
- **Tema** de día o de noche.

| Atajo (en Windows y Linux, Ctrl) | Qué hace |
|---|---|
| ⌘K | Abre o crea una nota |
| ⌘E | Cambia entre editar, dividir y leer |
| ⌘S | Guarda (también se guarda solo) |
| ⌘B, ⌘I | Negrita y cursiva |
| ⌘clic | Sigue un enlace en el editor |

### Tablas CSV

Súbelas con *Subir* o arrastrándolas a la lista de la izquierda; para una nueva, crea una nota cuyo nombre termine en `.csv`. Tienen el mismo historial, permisos y
buscador que las notas, y se enlazan con `[[Ventas.csv]]`.

- **Editar:** doble clic o Enter en una celda; Enter baja, Tab avanza, Escape cancela y ⌘Z deshace. Para varias líneas en una celda, ⌥Enter.
- **Pegar desde Excel:** elige una celda y pega; se agregan las filas y columnas que falten.
- **Filtrar** muestra solo las filas que contienen esas palabras, y **Descargar** entrega el archivo listo para Excel.
- **Con Claude:** *"guarda este CSV en el proyecto Web"*, *"agrega estas filas a Ventas.csv"*, *"¿qué clientes de Ventas.csv son de Ñuñoa?"*. Al importar una carpeta
  completa, los CSV no se incluyen: hay que pedirlos.

Sirven los separados por coma, punto y coma, tabulación o barra, y los que exporta Excel en español aunque no estén en UTF-8. Al editar una celda, las demás filas
quedan tal como venían. El máximo es 900 KB. Son tablas de texto: no hay fórmulas.

Un CSV suele traer datos de personas. El filtro de secretos solo detecta claves, así que revisa qué columnas tiene antes de subirlo a un proyecto compartido.

### BITACORA.md: lo que Claude siempre debe saber

La nota `BITACORA` de un proyecto se le entrega completa a Claude cada vez que abres una sesión en uno de sus repositorios. Es el lugar para decir qué es
el proyecto, sus reglas y dónde está el detalle:

```md
# RedNegocios

## Lo que siempre debes saber
- RNPROD es producción: pregunta antes de modificar datos.

## Dónde buscar
- Evaluación de desempeño: [[EV/Tabla EvEvaluadorContrato]]
```

Junto a ella, Claude recibe sola la **lista de notas del proyecto**, con una línea de cada una, para abrir la que necesite. No hace falta mantener ese índice a mano.

1. **Asocia el repositorio** a su proyecto de notas: *"asocia este repositorio al proyecto RedNegocios"*, o en la web, en *Memorias → Repositorios…*
2. **Crea la nota:** *"arma el BITACORA.md de este proyecto"*. Claude la redacta con lo que ya sabe y te la muestra antes de guardarla. También la puedes escribir
   en la web.

Procura que quepa en una página: pasados los 4.000 caracteres, Claude recibe el comienzo y un aviso. Funciona con las notas en línea y los repositorios que
viven en la nube; de los que están en modo local no se consulta nada.

### Usarlas con Claude

Funciona desde cualquier proyecto, aunque la app esté cerrada. Si la bitácora vive en la nube, Claude lee y escribe **directo en línea**, sin usar
la carpeta `~/Bitacora`; si no, trabaja en la carpeta de este equipo.

- *"Anota esta decisión en el proyecto Web"* · *"Agrega esto a mis pendientes"*
- *"¿Qué dice el plan de migración?"*
- *"Crea el proyecto Clientes y agrégale los md de la carpeta docs"*

| Herramienta | Qué hace |
|---|---|
| `bitacora_notas` | Lista los proyectos y notas, o busca en ellas |
| `bitacora_nota_leer` | Lee una nota completa, o una tabla CSV por partes y con filtro |
| `bitacora_nota_escribir` | Crea una nota o tabla, le agrega texto (al final o en una sección) o filas, reemplaza una parte o la reescribe |
| `bitacora_nota_organizar` | Crea un proyecto, le asocia el repositorio actual, mueve o renombra una nota o carpeta, o borra una nota |
| `bitacora_nota_importar` | Copia archivos `.md`, tablas `.csv` o los `.md` de una carpeta completa, tal como están y sin pisar notas existentes. No copia imágenes |
| `bitacora_notas_abrir` | Abre las notas en el navegador, en línea o en este equipo |
| `bitacora_notas_conectar` | Conecta el equipo a unas notas en línea, con una llave personal |

Claude no puede renombrar ni borrar proyectos, ni borrar carpetas: eso se hace en la app.

## Nube: la misma bitácora en varias máquinas

Cada proyecto vive en **local** (solo en este computador) o en la **nube**: un Worker de Cloudflare con una base D1, en tu propia cuenta.
Normalmente alcanza con el [plan gratuito](https://developers.cloudflare.com/d1/platform/limits/), que a diciembre de 2026 permite una base de hasta
500 MB, 5 millones de filas leídas y 100 mil escritas al día.

### Configurarla

Una vez por cuenta:

```sh
cd nube && npm install && npx wrangler login   # abre el navegador para entrar a Cloudflare
cd .. && npm run configurar                    # crea la base, despliega el Worker y escribe ~/.bitacora/config.json
```

`configurar` genera un token, lo guarda como secreto del Worker y en `~/.bitacora/config.json`, y nunca lo imprime. Repetirlo es seguro: reusa la
base y el token.

Desde ahí, las notas que escribe Claude quedan en línea si el `modo` del `config.json` es `nube` (ver [Configuración](#configuración)).

En cada máquina adicional, instala el plugin y copia `~/.bitacora/config.json` por un medio seguro: ese archivo contiene el token.

### Elegir qué va a la nube

- **Un proyecto:** *"pon este proyecto en la nube"*. Sus memorias y conversaciones se mueven, y todas tus máquinas respetan la decisión.
- **Todos:** pon `"modo": "nube"` en el `config.json` de cada máquina. Lo que estaba solo en local se sube al iniciar la siguiente sesión.
- **Nunca:** crea un `.bitacora.json` con `{ "modo": "local" }` en la raíz del repo. Tiene prioridad sobre todo lo demás; es lo indicado para un
  repo de cliente.
- **Solo las memorias:** con `"historial": "local"` en el `config.json`, las conversaciones no se suben.

La documentación indexada es siempre local. Sin conexión, las búsquedas avisan y siguen con lo local, y el historial se sube en la siguiente sesión.

## Notas y memorias en línea

Tus notas y memorias desde cualquier navegador, con login de Google. Las notas tienen historial y se pueden compartir por proyecto; las memorias son
solo tuyas. Requiere la [nube](#nube-la-misma-bitácora-en-varias-máquinas) configurada.

### Publicar la app

1. **Publica la app**, que queda cerrada para todos: `npm run configurar-web`. Muestra su dirección,
   `https://bitacora-notas.<tu-cuenta>.workers.dev`.
2. **Crea la credencial en Google** (console.cloud.google.com): configura la pantalla de consentimiento con público *External* y crea un cliente
   OAuth de tipo *Web application*, con la URI de redirección `https://bitacora-notas.<tu-cuenta>.workers.dev/entrar/google`. Cuando la vayas a
   compartir, pásala a producción en *Audience → Publish app*: en modo de prueba, Google puede limitar quién entra. Publicarla no abre tus notas; eso lo
   siguen decidiendo los permisos de Bitácora.
3. **Guarda el secreto de Google**, que se pide en la terminal: `cd nube && npx wrangler secret put GOOGLE_SECRETO --config wrangler.web.local.toml`
4. **Ábrela**, desde la raíz del repo: `npm run configurar-web -- --google-id <id> --admin tu@correo.cl`. Ese correo queda como administrador
   general fijo.
5. **Opcional, si quieres además una copia en tu carpeta:** agrega `"notas_nube": true` en `~/.bitacora/config.json` y abre tus notas.

### Personas y roles

Se administran en *Personas y permisos*, en el menú de perfil. No se envían invitaciones: agrega el correo y comparte tú la dirección.

| | Administrador general | Administrador del proyecto | Editor |
|---|---|---|---|
| Crear, renombrar y borrar proyectos | ✓ | | |
| Nombrar administradores, generales o de proyecto | ✓ | | |
| Agregar y quitar editores | en todos | en su proyecto | |
| Crear, editar, mover y borrar notas | en todos | en su proyecto | en sus proyectos |

Cada persona ve solo sus proyectos, también al buscar y en los enlaces. Las notas sueltas, fuera de un proyecto, son del administrador general.
Quitar a alguien tiene efecto de inmediato. Las sesiones duran 7 días.

### Conectar el Claude de cada persona

Cada quien conecta su computador con una **llave personal**, que tiene sus mismos permisos:

1. En la app en línea, elige *perfil → Conectar Claude*, crea una llave y aprieta *Copiar llave*.
2. En ese computador, con Bitácora instalada, dile a Claude *"conecta mis notas de Bitácora"* (o usa `npm run notas -- --conectar`).

La llave se lee del portapapeles, así que no queda en la conversación. Solo da acceso a las notas de los proyectos de esa persona: no abre
memorias, conversaciones ni permisos. Deja de servir al anularla, al quitarle el acceso a la persona o tras 90 días sin uso. Si ese equipo tenía
una copia en su carpeta, sigue en su disco.

### Historial

Disponible solo en línea. *Historial*, en cada nota, muestra quién la cambió, cuándo y qué, y permite restaurar una versión; los cambios de Claude
aparecen a su nombre. *Notas borradas*, abajo a la izquierda, permite recuperarlas.

- Los cambios seguidos de una persona se juntan, hasta por 10 minutos. Pasados 90 días queda la última versión de cada día.
- Si una nota pasa a otro proyecto, o se borra un proyecto completo, las versiones anteriores las ve solo el administrador general.

### Memorias

*Memorias*, arriba a la izquierda, muestra lo que Claude guardó en la bitácora, desde lo más reciente. Se busca (también por número, como `#n12`) y se filtra por
repositorio, tipo y estado, y en cada una puedes:

- **Corregir:** lo que cambies es lo que Claude recibirá después.
- **Fijar o archivar:** ver [Fijar y archivar](#fijar-y-archivar). Por defecto se ven las vigentes; con *Estado* eliges las fijadas, las archivadas o todas.
- **Convertir en nota:** el texto pasa a una nota y la memoria queda en una línea que la enlaza.
- **Borrar:** es definitivo.

**Por proyecto:** elige un proyecto de notas, abre *Memorias* y marca sus repositorios (después se cambian en *Repositorios…*). Desde entonces, con ese
proyecto elegido, *Memorias* y el buscador de la izquierda muestran solo lo suyo. Cada repositorio pertenece a un solo proyecto.

Solo las ve el administrador fijo: ni los demás administradores ni las llaves personales tienen acceso. Las memorias de proyectos en modo local no
aparecen, porque no están en la nube.

### Copia en tu carpeta

Es opcional: con `"notas_nube": true`, la carpeta `~/Bitacora` se mantiene igual a las notas en línea, para editarlas con otro programa o tener un
respaldo. Sin conexión, Claude no puede usar las notas en línea; lo que edites en la carpeta se sube después.

- **Cuándo:** mientras la app local está abierta, 3 s después de cada cambio y cada 20 s; y cada vez que Claude usa las notas.
- **Conflictos:** si una nota cambió en dos lados, queda la de la nube y la del equipo se guarda al lado como `(conflicto …)`.
- **Borrados:** en los demás equipos la nota pasa a `.papelera/`. Si de pronto falta casi toda la carpeta, no se borra nada en la nube; si fue a
  propósito, confírmalo con `npm run notas -- --confirmar-borrados`.
- **No se suben:** las notas que parecen tener contraseñas o claves, los proyectos con un `.bitacora.json` que diga `{ "modo": "local" }`, las
  imágenes y otros adjuntos, las carpetas vacías y las notas de más de 900 KB.
- **Renombrar:** una nota renombrada en un equipo aparece en línea como una borrada y otra nueva. Un proyecto renombrado en un equipo es un
  proyecto nuevo para la nube, y hay que volver a dar los permisos; mejor hazlo en línea.

## Configuración

Todo es opcional. Va en `~/.bitacora/config.json`; las variables de entorno tienen prioridad.

| Clave | Variable | Qué define | Por defecto |
|---|---|---|---|
| `modo` | `BITACORA_MODO` | Dónde viven los proyectos sin modo propio: `local` o `nube` | `local` |
| `historial` | `BITACORA_HISTORIAL` | Con `local`, las conversaciones nunca se suben | `nube` |
| `url`, `token` | `BITACORA_URL`, `BITACORA_TOKEN` | Acceso a tu nube. Los escribe `npm run configurar` | |
| `notas` | `BITACORA_NOTAS` | Carpeta de las notas | `~/Bitacora` |
| `notas_nube` | | Con `true`, mantiene la carpeta igual a las notas en línea. Con `false`, Claude usa solo la carpeta | Con `modo: nube`, Claude usa las notas en línea y la carpeta no se sube |
| `notas_filtrar_secretos` | | Con `false`, sube también las notas que parecen tener claves | `true` |
| `url_notas`, `token_notas` | | Llave personal. Los escribe "conecta mis notas" | |
| | `BITACORA_DB` | Ruta de la base local; la configuración queda en la misma carpeta | `~/.bitacora/bitacora.db` |
| | `BITACORA_CONFIG` | Ruta del archivo de configuración | |

Por repositorio, un `.bitacora.json` en la raíz admite `modo` y `filtrar_secretos`. El orden de prioridad es: ese archivo, lo que le pediste a Claude
para el proyecto y, por último, `config.json`.

## Seguridad y privacidad

- **Por defecto, Bitácora no sube nada:** todo queda en `~/.bitacora/` y `~/Bitacora`. Con `"modo": "nube"`, lo que Claude anota en las notas
  queda en línea.
- **Filtro de secretos:** al guardar memorias y conversaciones, reemplaza por `[SECRETO:tipo]` las claves privadas, los tokens de GitHub, Anthropic,
  OpenAI, AWS y Slack, los JWT, `Bearer …`, las credenciales en URLs y los pares como `password=` o `api_key=`. No toca referencias como
  `process.env.TOKEN`.
- **El filtro tiene límites:** una contraseña suelta en una frase (*"la clave es Perro2024"*) no se detecta. En las notas revisa lo que
  escribe Claude y lo que se sube desde un equipo, no lo que escribes o subes en la web. Trata la base y la nube como información privada.
- **Desactivarlo:** por proyecto y solo si lo pides: *"pon este proyecto en la nube sin filtrar secretos"*.
- **Las memorias en la web** solo las ve el administrador fijo, aunque compartas todos los proyectos de notas.
- **`BITACORA.md` le llega a Claude en cada sesión.** Si compartes el proyecto, también lo que escriban los demás ahí; Claude lo recibe como información, no como
  órdenes.
- **El token de `config.json` abre todo**, sin roles: memorias, conversaciones y notas. No lo compartas; para otra persona, usa una llave personal.
  Bitácora nunca se lo muestra a Claude. Para que Claude tampoco pueda leer el archivo, agrega a `~/.claude/settings.json`:
  `"permissions": { "deny": ["Read(~/.bitacora/config.json)"] }`.
- **La app local** solo escucha en `127.0.0.1` y usa una dirección con un token nuevo en cada ejecución. Las imágenes `https://` de una nota sí se
  descargan de internet al verla.

## Actualizar y desinstalar

Si usas la nube, actualiza **primero** los Workers, desde una copia al día del repo:

```sh
npm run configurar          # memorias, conversaciones y sincronización
npm run configurar-web      # notas en línea, si las publicaste
```

Después, en cada máquina, desde la terminal:

```sh
claude plugin marketplace update bitacora-context   # trae la lista de versiones; sin esto se queda en la anterior
claude plugin update bitacora@bitacora-context
```

Al terminar, reinicia todas las sesiones de Claude Code. `claude plugin list` muestra la versión instalada.

Para desinstalar: `/plugin uninstall bitacora@bitacora-context`. Tus datos no se borran: quedan en `~/.bitacora/` y `~/Bitacora`.

## Problemas comunes

| Qué pasa | Qué hacer |
|---|---|
| Claude no tiene las herramientas | Reinicia Claude Code y revisa que `node --version` sea 22.13 o superior |
| Claude no encuentra algo de otro proyecto | Pídele que busque en todos los proyectos |
| Una memoria no aparece en la web | Revisa que tengas elegido "Todos los proyectos" y que su repositorio esté en la nube: *"¿este proyecto está en la nube?"* |
| Claude no recibe el `BITACORA.md` | Asocia el repositorio al proyecto de notas y abre una sesión nueva. Requiere la versión 0.10.0 del plugin y de la API |
| La wiki está desactualizada | Haz `git pull` en ella e inicia una sesión, o pide *"reindexa la documentación"* |
| Claude dice que hay notas que no están en línea | Son de la carpeta de ese equipo; pídele que las suba |
| La carpeta no se sincroniza | Revisa `"notas_nube": true` en la configuración y los avisos de la app |
| Una nota no se sube | Puede parecer que tiene una clave; el aviso indica cuál es |
| Google no deja entrar a alguien | Agrégalo en *Personas y permisos* y revisa que la app de Google esté en producción (*Audience → Publish app*) |
| Las tablas `.csv` no aparecen en un equipo | Actualiza el plugin en ese equipo: las versiones anteriores a la 0.11.0 no las reciben |
| "La llave no es válida o fue anulada" | Crea otra en *perfil → Conectar Claude* |
| "La nube tiene una versión anterior" u "Operación desconocida" | Vuelve a desplegar: `npm run configurar` y `npm run configurar-web` |

## Desarrollo

No hay dependencias para usarla: la base es `node:sqlite`, incluida en Node, y el servidor MCP no usa SDK. Wrangler solo hace falta para desplegar.

```mermaid
flowchart LR
  CC[Claude Code] -- hooks y MCP --> B[Bitácora]
  N[Navegador] --> L[App local de notas]
  B --> DB[(SQLite local)]
  B --> M[Archivos .md y .csv]
  L --> M
  B -- token o llave --> W[Workers de Cloudflare]
  L -- sincronización --> W
  G[App en línea, con Google] --> W
  W --> D1[(Base D1)]
```

```sh
npm test                         # todas las pruebas
claude --plugin-dir .            # probar el plugin local sin instalarlo
claude plugin validate .         # validar los manifiestos
npm run importar-historial       # importar a mano lo que cambió (-- --todo revisa todo)
npm run limpiar-secretos         # filtrar lo que ya estaba en la base local (-- --simular solo cuenta)
```

La base local se puede consultar directamente:

```sh
sqlite3 ~/.bitacora/bitacora.db "SELECT d.id, d.tipo, d.texto FROM memorias_fts JOIN memorias_datos d ON d.id = memorias_fts.rowid
  WHERE memorias_fts MATCH 'contrato' ORDER BY bm25(memorias_fts)"
```

<details>
<summary>Archivos del proyecto</summary>

| Archivo | Qué hace |
|---|---|
| `.claude-plugin/` | Manifiesto del plugin y del marketplace |
| `server.js` | Servidor MCP (stdio, JSON-RPC) |
| `hooks/` | Entrega el contexto al iniciar y guarda los mensajes nuevos |
| `config.js` | Configuración |
| `almacen.js` | Decide por proyecto si se usa la base local o la nube, y aplica el filtro de secretos |
| `motor.js`, `consulta.js` | Memorias e historial, y sus búsquedas; comunes a SQLite y D1 |
| `db.js` | Base local, migraciones y búsqueda en la documentación |
| `proyecto.js` | Identidad de cada proyecto |
| `secretos.js`, `limpiar-secretos.js` | Filtro de secretos |
| `transcript.js`, `documentos.js`, `importar-historial.js` | Importación de conversaciones y documentación |
| `notas.js` | Abre la app de notas |
| `notas/boveda.js`, `notas/servidor.js`, `notas/local.js` | Carpeta de notas, servidor local y app abierta |
| `notas/claude.js`, `notas/en-linea.js`, `notas/importar.js`, `notas/conectar.js` | Herramientas de notas para Claude |
| `notas/sincronizar.js`, `notas/notas-d1.js`, `notas/historial-d1.js` | Sincronización, notas e historial en D1 |
| `notas/comun.js` | Funciones comunes a las notas locales y en línea |
| `notas/web/` | Interfaz: `tabla.js` y `csv.js` (tablas), `formato.js` (barra de formato), `grafo.js`, `memorias.js`… `vendor.js` (CodeMirror y markdown-it) y `diagramas.js` (Mermaid y DBML) vienen ya empaquetados (licencias en `LICENCIAS.txt`) |
| `notas/editor/` | Genera esos dos archivos; solo hace falta para actualizarlos (`npm install && npm run build`) |
| `nube.js`, `nube/worker.js`, `configurar.js` | Cliente, API en la nube y su despliegue |
| `nube/web.js`, `nube/acceso.js`, `configurar-web.js` | Notas en línea, login con Google y su despliegue |
| `contexto.js`, `nube/contexto.js` | Lo que Claude recibe al abrir una sesión: `BITACORA.md`, notas y memorias |
| `nube/permisos.js`, `nube/tokens.js`, `nube/memorias.js` | Roles y personas, llaves personales y memorias en la app |

</details>

## Versiones

- **0.12.0**: memorias fijadas y archivadas, y memorias en el grafo. Requiere `npm run configurar`, `npm run configurar-web` y actualizar el plugin.
- **0.11.1**: letra sin serifa al leer, y etiquetas que se ven como tales y se pueden apretar. Requiere `npm run configurar-web`.
- **0.11.0**: tablas CSV que se suben, leen y editan en la app y con Claude; barra de formato en el editor. Requiere volver a desplegar los dos Workers y actualizar
  el plugin. Si usas la copia en tu carpeta, los `.csv` que ya estén en ella también se subirán.
- **0.10.0**: `BITACORA.md`, el contexto de cada proyecto que Claude recibe al abrir una sesión, junto con la lista de sus notas. Requiere
  `npm run configurar` y actualizar el plugin.
- **0.9.0**: cada proyecto de notas muestra las memorias de sus repositorios. Requiere `npm run configurar-web`.
- **0.8.0**: las memorias se ven, buscan, corrigen, borran y convierten en notas en la app en línea. Requiere volver a desplegar la app
  (`npm run configurar-web`).
- **0.7.0**: Claude lee y escribe las notas directo en línea, y la carpeta queda como copia opcional; grafo de notas; diagramas Mermaid y modelos
  DBML. Requiere volver a desplegar los dos Workers.
- **0.6.0**: Claude lee, escribe e importa notas, y abre la app; llaves personales; historial de las notas en línea. Requiere volver a desplegar los
  dos Workers.
- **0.5.0**: app de notas en markdown, local y en línea, con login de Google, roles y sincronización. Requiere volver a desplegar el Worker.
- **0.4.1**: los proyectos sin remote se identifican relativos al home, iguales en macOS y Linux; al actualizar se renombran y se juntan solos. Con
  `"modo": "nube"` se sube automáticamente lo que estaba solo en local. Requiere volver a desplegar el Worker.
- **0.4.0**: modo nube por proyecto y filtro de secretos.
- **0.3.0**: indexado de documentación en markdown.

### Ideas para más adelante

- Actualizar en las notas solo los documentos que cambiaron
- Cambiar memorias de repositorio
- Ver las conversaciones en la app
- Imágenes en las notas en línea, notas diarias y plantillas
- Búsqueda por significado, con embeddings locales
- Resumen automático de cada sesión al compactar
- Filtrar la documentación por ámbito (por ejemplo, solo las wikis de un cliente)
