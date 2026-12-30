# Reglas de nodos y conexiones de Anthill

## Cómo funcionan

### Tableros

- Hay un solo tipo de tablero, tanto para organizar ideas como para ejecutar tareas.
- Un nodo empieza como una idea. Se convierte en una tarea cuando le asignas un responsable.
- Los antiguos tableros de ejecución se adaptan al formato actual al abrirlos. Sus nodos y conexiones se conservan.

### Nodos y puertos

- Puedes añadir tantas entradas y salidas como necesites. Cada una tiene un nombre, una descripción y un tipo de valor.
- En horizontal, las entradas quedan a la izquierda y las salidas, a la derecha. En vertical, las entradas quedan arriba y las salidas, abajo.
- Si solo hay un puerto y no tiene nombre, queda sin etiqueta. Cuando hay más de uno, se numeran con etiquetas como «Entrada 1».
- Si borras un puerto, sus conexiones se trasladan al puerto contiguo. Si resultan conexiones duplicadas, Anthill conserva una sola.
- Dos puertos con tipos de valor diferentes no se pueden conectar. Si alguno tiene el tipo sin definir, sí se pueden conectar.
- Las salidas de un nodo de decisión representan resultados. Cambiar el nombre de una salida cambia el resultado. Al quitarla, se eliminan también las conexiones de ese resultado.
- Los nodos de aprobación tienen una salida de aprobación y otra de rechazo. Si ya tienen dos salidas con nombre, usan esas dos.

### Conexiones

- Puedes mover los extremos de una conexión y su tirador. Anthill calcula el trazado entre ellos.
- Cuando no necesita esquivar nodos, la conexión tiene forma de S. El tirador no cambia esa curva.
- Entre nodos, pasa por el centro del espacio libre. Si hay otra línea en el mismo hueco, se desplaza ligeramente para dejar sitio.
- El tirador indica por qué lado deben pasar las conexiones. Al seleccionar una línea, aparece una guía punteada que pasa por el tirador.
- La posición del tirador se guarda como una distancia desde el punto medio entre los extremos. Si mueves los nodos, el tirador se desplaza con ellos y la línea vuelve a elegir por dónde pasar.
- Las conexiones que vuelven atrás salen y entran con esquinas redondeadas.
- En un cruce, la línea con más pendiente salva la otra con un semicírculo. Si una línea horizontal cruza dos líneas paralelas, las salva en un solo salto. Si hay más de 250 conexiones, se omiten los saltos.
- Una conexión que va directamente a un nodo dentro de un grupo se dibuja sobre el fondo y la barra de título del grupo. Un círculo pequeño marca dónde cruza su borde.
- Hay tres opciones de color. La automática ajusta el contraste del color del tema con el fondo a un mínimo de 4,5. La de los nodos crea un degradado entre los colores de ambos extremos. La del tema usa su color tal cual.
- Al cambiar entre horizontal y vertical, el tirador gira con el trazado. **Organizar** quita los ajustes manuales del tirador.
- El clic derecho en el tirador y **Organizar** recuperan el trazado automático. El doble clic en el tirador permite editar el nombre de la conexión.

### Grupos

- Un grupo funciona como una carpeta. Agrupar o desagrupar conserva las posiciones de los nodos y las conexiones del interior.
- Arrastra la barra de título para mover el grupo con sus nodos. Puedes arrastrar nodos hacia dentro o hacia fuera.
- Los grupos también pueden tener entradas y salidas. Al plegarlos, quedan en una sola tarjeta.
- **Organizar** alinea en una fila los nodos individuales del grupo.

### Tableros enlazados

- Un enlace es un grupo que apunta a otro tablero. El contenido se mantiene en un único tablero original.
- El contenido se edita en el original. Si seleccionas, arrastras o sueltas una conexión sobre el contenido enlazado, la acción se aplica al enlace entero.
- Los enlaces no admiten puertos propios. Las conexiones que entran representan todos los primeros pasos del original. Las que salen representan todos los últimos pasos.
- Si el original crece, los nodos adyacentes se apartan. Sus nuevas posiciones se guardan en la próxima edición.
- Puedes desplegar hasta seis niveles de enlaces y hasta 5.000 nodos. Si se supera un límite, Anthill muestra el motivo e impide ejecutar el tablero.
- Si el original tiene otra orientación, el enlace se muestra con la del tablero que lo contiene. La orientación del original se conserva.

### Posiciones fijas

- Al fijar con la chincheta un nodo o grupo, conserva su posición al organizar, al usar las flechas, al arrastrar o al plegar y desplegar sus vecinos.
- Los demás nodos se apartan para respetar la posición fija.
- La posición se fija con respecto al grupo que contiene el nodo. Si mueves el grupo, el nodo se mueve con él.
- Al copiar un grupo, las posiciones fijas quedan fuera de la copia.

### Ejecución

- La pestaña **Ejecutar** empieza con un campo de texto. Describe el resultado que quieres y Anthill propone quién se encarga de cada paso, qué modelo usar y qué debe hacer.
- **Pulir con IA** reformula el texto como objetivo y condiciones. Si falta información, hace hasta tres preguntas. Puedes restaurar el texto anterior.
- El tablero cambia cuando aplicas la propuesta. Después puedes revertirla entera con una sola acción de Deshacer.
- Si el tablero aún no tiene un flujo conectado, Anthill crea los pasos. Si ya tiene uno, solo configura los pasos existentes.
- Para configurar solo ciertos nodos, selecciónalos arrastrando y pulsa **Sugerir una estructura**.
- Anthill guarda en el tablero el texto que escribes. Al ejecutar, todos los pasos de agente reciben ese texto como objetivo general.
- En un paso de revisión humana puedes dejar un mensaje. Ese mensaje pasa a ser el resultado del paso.
- Pueden ejecutarse en paralelo hasta tres pasos de agente que no dependan unos de otros.
- Cualquier persona con sesión iniciada puede ejecutar y revisar. Solo el propietario puede aprobar comandos del ordenador.

- El flujo se ejecuta tal como aparece en el tablero. Los nodos y conexiones conservan sus ID, así que el progreso aparece sobre el mismo diagrama.
- Anthill añade el inicio y el fin automáticamente. Si ya los dibujaste, usa los tuyos.
- Si hay un paso de la ruta de ejecución sin responsable, la pestaña **Ejecutar** pide que lo asignes primero.
- Las líneas que se dividen o juntan en las entradas o salidas de un grupo son rutas de ejecución. Si una línea toca el grupo sin pasar por un puerto, representa todos los primeros pasos del grupo si llega a él, o todos los últimos si sale de él.
- Si llegan varias rutas a un paso, este espera a todas las que puedan alcanzarlo.
- Una ruta que vuelve atrás necesita un paso de decisión o de aprobación. Si falta, Anthill te avisa antes de ejecutar. El valor inicial es de cinco repeticiones como máximo. Puedes cambiarlo en **Propiedades**.
- En un paso de **Escribir manualmente**, el texto introducido pasa al siguiente paso como resultado. Si está vacío, Anthill te avisa antes de empezar.
- Los pasos asignados a agentes arrancan en cuanto comienza la ejecución.
- Los agentes son Codex, Claude Code y Grok. Los nodos que antes estaban asignados a Antigravity se conservan. Anthill te pide elegir un modelo antes de ejecutarlos.
- Las notas que están en la ruta se atraviesan sin ejecutar ninguna tarea. Las ideas y notas que quedan aisladas se omiten. Los pasos con responsable se ejecutan aunque estén desconectados.
- El historial de ejecución excluye los fragmentos privados de los textos de origen, incluidos los de tableros enlazados.
- Si un grupo termina en aprobación, su salida se activa al aprobar. Si termina en decisión, sigue la línea del resultado indicado. Las líneas sin resultado indicado reciben los resultados que no estén asignados a otra línea. Si todos están asignados, siguen el resultado de la primera salida.
- El inicio y el fin de un tablero enlazado actúan como puntos de paso. Las tareas usan la carpeta del Mac del tablero que contiene el enlace.

### Editores invitados

- En un tablero sin tareas de ejecución, puedes editar los nombres y las descripciones de los puertos.
- En un tablero con tareas, los puertos, los grupos y la configuración de ejecución quedan reservados al propietario.
- Solo el propietario puede añadir o quitar enlaces a otros tableros. Los invitados tampoco ven el título ni el contenido del original.

### Lista de tableros

- Un proyecto agrupa tableros bajo un nombre. Puedes crearlo sin vincular una carpeta. Al deshacer el grupo, conservas los tableros.
- Cada tablero pertenece a un solo proyecto. Los tableros fijados aparecen arriba.
- La lista muestra hasta 30 tableros de entrada. Puedes mostrar más o buscar con ⌘K. La búsqueda también consulta el texto de los nodos.

## Archivos de código

| Regla | Archivo |
|---|---|
| Añadir, nombrar, ordenar y eliminar puertos | `packages/web/src/portCommands.ts` |
| Abrir tableros antiguos | `packages/web/src/asBoard.ts` |
| Convertir ideas en tareas | `packages/web/src/work.ts` |
| Trazar conexiones | `packages/web/src/branchCurve.ts` |
| Saltos en las conexiones y círculos en bordes | `packages/web/src/wireHops.ts` |
| Elegir modelos | `packages/web/src/modelChoice.ts` |
| Proyectos y búsqueda | `packages/server/src/shelf.ts`, `packages/web/src/shelf.ts` |
| Posiciones, organización y posiciones fijas | `packages/web/src/islands.ts` |
| Grupos | `packages/web/src/groupEdit.ts` |
| Desplegar tableros enlazados y filtrar las ediciones que se guardan | `packages/core/src/boardLinks.ts` |
| Leer tableros enlazados e impedir ciclos de enlaces | `packages/server/src/board-links.ts`, `packages/web/src/boardLinks.ts` |
| Calcular el flujo de ejecución | `packages/core/src/runView.ts` |
| Plantillas | `packages/core/src/templates.ts` |
