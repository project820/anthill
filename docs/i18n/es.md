# Anthill

[![English](../images/languages/en.svg)](../../README.md) [![한국어](../images/languages/ko.svg)](ko.md) [![日本語](../images/languages/ja.svg)](ja.md) [![简体中文](../images/languages/zh-Hans.svg)](zh-Hans.md) [![繁體中文](../images/languages/zh-Hant.svg)](zh-Hant.md) ![Español](../images/languages/es-on.svg) [![Français](../images/languages/fr.svg)](fr.md)

**Una pizarra para dibujar mientras hablas y ejecutar lo que dibujas.** Conecta tus ideas en nodos y Codex, Claude Code y Grok seguirán el orden que marques. Anthill funciona en tu Mac.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/es/submarine-demo-dark.webp">
  <img src="../images/es/submarine-demo-light.webp" alt="Al decir «Añade Comprobar el anticipo después de Comprobar existencias», Submarine muestra el nuevo nodo entre dos pasos. Al oír «Guarda», aplica el cambio.">
</picture>

*El diálogo de la demostración está preparado de antemano.*

[Última versión, 1.9.0](#novedades-de-la-versión-190) · [Presentación](#qué-puedes-hacer-con-anthill) · [Inicio rápido](#inicio-rápido) · [Submarine](#submarine) · [Ver un tablero junto con un chat](#ver-un-tablero-junto-con-un-chat) · [Ejecutar en otro Mac](#ejecutar-tableros-en-otro-mac) · [Inicio y configuración](#inicio-y-configuración) · [Iniciar sesión](#iniciar-sesión)

## Novedades de la versión 1.9.0
<!-- section: 최신 릴리스 1.9.0 -->

Los chats de Codex, Claude Code y Grok pueden dibujar diagramas en Anthill y comentarlos contigo mientras ves el mismo tablero. Para ejecutar un comando del ordenador, el propietario confirma su identidad con la huella o el móvil.

![Pantalla de Bocetos de chats. La lista de la izquierda agrupa los bocetos por chat. En la barra superior puedes pasar de página o conservar un boceto.](../images/es/v1.9.0-sketchbook.jpg)

- **El chat se ofrece a dibujar.** Si la conversación tiene varias ramas o pasos, el chat puede dibujarlos en Anthill. Los bocetos de cada chat se agrupan.
- **El chat responde cuando editas el tablero.** Si cambias una conexión o un paso, el chat explica qué significa el cambio y te pregunta si quieres continuar.
- **Confirma tu identidad cada vez que apruebes un comando.** Usa Touch ID en el Mac o una llave de acceso en el móvil.
- **Conecta con un solo clic.** Registra las herramientas y la habilidad a la vez para Codex, Claude Code y Grok Build. En Terminal, usa `anthill setup`.
- **Actualiza también los demás Mac que ejecutan tableros.** Las versiones anteriores no pueden mostrar la ventana de Touch ID.

[Notas completas de 1.9.0](es/releases/v1.9.0.md) · [Todas las versiones](https://github.com/project820/anthill/releases)

## Qué puedes hacer con Anthill
<!-- section: 제품 소개 -->

### Edita el tablero hablando y señalando
<!-- section: 말하고 가리켜 보드를 고친다 -->

Activa **Submarine** y di: Añade «Comprobar el anticipo» después de «Comprobar existencias». Puedes señalar un nodo con el ratón y decir «aquí» para indicar a cuál te refieres. Revisa la vista previa y di «Guarda» o pulsa **Confirmar**.

![Vista previa de Submarine tras insertar el nodo Comprobar el anticipo. Debajo aparecen los botones Cancelar y Confirmar.](../../packages/web/src/intro/es/submarine.webp)

*Captura de la aplicación con un tablero y respuestas preparados para la demostración.*

### Ejecuta el flujo que has dibujado
<!-- section: 그린 순서대로 실행한다 -->

Crea y conecta nodos con Tab y Enter. Describe el resultado que quieres y la IA te propondrá pasos y responsables. Asigna cada paso a un agente o a una persona.

Anthill sigue las conexiones de ejecución del tablero. Cuando llega a un paso de aprobación, espera la decisión de una persona. Los comandos del ordenador se ejecutan cuando el propietario confirma su identidad y los aprueba.

![Tras redactar la presentación de una librería, el paso de revisión queda a la espera de aprobación.](../../packages/web/src/intro/es/run.webp)

### Mira el mismo diagrama que el chat
<!-- section: 대화와 같은 그림을 본다 -->

Si un diagrama ayuda en una conversación con Codex, Claude Code o Grok, el chat puede dibujarlo en un tablero. Si cambias una conexión, el chat explica qué significa el cambio y te pregunta qué hacer a continuación. Consulta [Ver un tablero junto con un chat](#ver-un-tablero-junto-con-un-chat).

### Programa la ejecución automática
<!-- section: 정한 때에 알아서 실행한다 -->

Elige un tablero y la condición para iniciarlo. Anthill lo ejecutará aunque no estés. Si hace falta tu aprobación, se detiene y avisa al móvil y al Mac. Consulta [Automatizaciones](#automatizaciones).

![Seis automatizaciones. Cada fila conecta la condición de inicio, el tablero y el resultado. Los iconos y colores distinguen las que esperan aprobación, tienen un error, están en ejecución o se han completado.](../images/es/automation.webp)

*Captura de la aplicación con un tablero y respuestas preparados para la demostración.*

### Elige qué generar y cómo se ve el tablero
<!-- section: 결과물과 보드 모양을 고른다 -->

Elige qué debe generar cada paso.

- **Texto y tablas.** Puedes guardar las tablas en Excel.
- **Presentaciones y páginas web.** Puedes guardarlas en PPT y HTML, respectivamente.
- **Imágenes y tarjetas.** También puedes generar vídeos.

En **Estilo**, elige el tema y el estilo visual. También puedes cambiar la forma de los nodos y de las conexiones.

<img src="../../packages/web/src/skins/es/blueprint.jpg" width="280" alt="Estilo visual Plano"> <img src="../../packages/web/src/skins/es/editorial.jpg" width="280" alt="Estilo visual Editorial">

## Inicio rápido
<!-- section: 빠른 시작 -->

Necesitas macOS y Node 22.13 o posterior. Descarga o clona el repositorio y abre Terminal en su carpeta raíz. Ejecuta estos comandos.

```sh
npm install
npm run build
bin/aflow-deploy
```

Abre [Anthill en tu Mac](http://127.0.0.1:4848/). Con esta instalación, Anthill se inicia cuando abres sesión en macOS. La primera vez que lo abras, verás la [pantalla de inicio de sesión](#iniciar-sesión).

Una vez instalado, puedes abrir [la presentación de Anthill](http://127.0.0.1:4848/intro.html). Para arrancarlo desde la terminal, consulta [Inicio y configuración](#inicio-y-configuración).

Para usar la IA basta con tener instalado y autenticado uno de estos clientes: Codex, Claude Code o Grok. Con la configuración predeterminada, Submarine usa la sesión de Claude Code.

**Idioma de la aplicación.** Al entrar por primera vez, Anthill elige el primer idioma compatible de tus preferencias del navegador. Si ninguno coincide, usa el inglés. Si el navegador ya usaba Anthill y no guardó una preferencia de idioma, conserva el coreano.

Puedes cambiar el **Idioma de la aplicación** en la pantalla de inicio de sesión y en **Nuevo tablero**. Si todavía no tienes tableros, esa ventana se abre al iniciar sesión. Desde un tablero, abre **Ajustes → Pantalla e idioma → Idioma de la aplicación**. **Pantalla e idioma** es la primera pestaña que se abre en **Ajustes**. El navegador recuerda la elección.

Cambiar de idioma conserva el contenido del tablero. Las respuestas de la IA y los nodos nuevos usan ese idioma de forma predeterminada. Si indicas un nombre o pides otro idioma para un resultado manual, se utiliza tu indicación. Las citas, los nombres de archivo, el código, las cifras y las unidades conservan sus valores.

## Submarine
<!-- section: 서브마린 -->

Pulsa **Submarine** encima del tablero. La primera vez verás qué información se envía y a quién. Revisa el aviso antes de dar tu consentimiento.

| Para | Qué hacer |
|---|---|
| Editar | Di qué quieres cambiar y dónde. Puedes añadir, borrar, mover y ordenar nodos y conexiones, así como cambiar sus nombres y textos. |
| Señalar | El puntero se convierte en una varita. Haz clic en un nodo, rodéalo o mueve el puntero sobre él mientras dices «aquí». |
| Guardar | Revisa la vista previa y pulsa **Confirmar**, o di «Guarda». Si Submarine te pide confirmación en pantalla, pulsa **Confirmar**. Para descartar la propuesta, pulsa **Cancelar** o di «Cancela la propuesta». |
| Deshacer | Di «Deshazlo» o pulsa **Deshacer el último cambio**. |
| Detener | La barra espaciadora detiene el trabajo y el micrófono. Si dices «Para», se detiene el trabajo y el micrófono sigue escuchando. |
| Pedir cambios por escrito | Escribe en el campo de la pestaña **IA** de la derecha. |
| Retirar el consentimiento | Pulsa **Retirar consentimiento** en la pestaña **IA**. Submarine también se apaga. |

| Datos | Destino |
|---|---|
| Voz | El Mac que ejecuta Anthill transcribe el audio. El audio no se envía al proveedor de IA. |
| Texto, conexiones y disposición del tablero, elementos señalados y conversación reciente con Submarine y la pestaña IA | Con tu consentimiento, la configuración predeterminada envía estos datos a Claude Sonnet 5.6 de Anthropic con la cuenta de Claude Code de este Mac. |
| Mensajes y respuestas de Submarine | Se guardan en la pestaña **IA**. Si luego preguntas directamente en esa pestaña, su modelo también recibe la conversación reciente. |
| Contenido de grupos plegados y mensajes anteriores sobre ellos | Submarine los excluye de sus envíos posteriores. Los datos que ya se enviaron no se pueden retirar. Una pregunta directa en la pestaña **IA** incluye el contenido plegado. |

**Prepara la entrada de voz.** Necesitas macOS 26 o posterior, las herramientas de línea de comandos de Xcode y el modelo local de reconocimiento de voz de la región seleccionada. Si el navegador pide acceso al micrófono, permítelo para Anthill. Si se denegó antes, revisa el permiso del sitio y el del navegador en **Ajustes del Sistema → Privacidad y seguridad → Micrófono**.

En **Ajustes → Pantalla e idioma → Entrada de voz**, la opción inicial es **Igual que la aplicación**. Puedes elegir otra opción para dictar en un idioma y recibir respuestas y títulos nuevos en el idioma de la aplicación. El navegador recuerda una opción de voz elegida por separado. Si cambias la región mientras Submarine escucha, vuelve a activarlo.

| Idioma de la aplicación | Región de voz disponible en Anthill |
|---|---|
| Coreano | `ko-KR` |
| Inglés | `en-US` |
| Japonés | `ja-JP` |
| Chino simplificado | `zh-CN` |
| Chino tradicional | `zh-TW` o `zh-HK`, según tus preferencias o tu selección |
| Español | `es-ES` |
| Francés | `fr-FR` |

Anthill comprueba el modelo de voz en el Mac que aloja el servidor. Aunque hayas asignado el tablero a otro Mac, el modelo de voz se instala en el servidor. Si falta, el [propietario](#iniciar-sesión) abre **Revisar instalación** en **Nuevo tablero** o en **Ajustes → Pantalla e idioma**. Revisa el nombre del Mac de destino y la región, y pulsa **Instalar** para iniciar la descarga.

Al cambiar de idioma, Anthill solo consulta el estado del modelo. Si ya está instalado, se reutiliza. En un servidor con el modo compartido activado, la instalación está bloqueada.

Puedes elegir **Más tarde** en **Nuevo tablero** y seguir escribiendo. Usa **Volver a comprobar** para consultar de nuevo el estado. La disponibilidad y la calidad del reconocimiento varían según macOS, la región y el modelo. En el Mac de referencia con macOS 27.3.1 se constató que `ko-KR` estaba instalado. Las otras regiones de Apple de la tabla, incluida `es-ES`, quedan pendientes de verificación de instalación y reconocimiento con habla real. Northpole es una opción local para la voz en coreano.

**Reservas de modelos de voz.** macOS fija el límite de reservas. En el Mac de referencia era de 5. El número de modelos instalados se mide por separado.

Si se alcanza el límite y hay una reserva disponible para liberar, elige una en **Reserva de Anthill que quieres liberar**. Pulsa **Revisar la reserva**, comprueba el Mac y el modelo, y pulsa **Liberar reserva**. Anthill solo ofrece reservas que adquirió desde que se inició este proceso del servidor. Solo el [propietario](#iniciar-sesión) puede liberar la reserva. La instalación del nuevo modelo requiere otra confirmación. Es posible que más adelante tengas que volver a descargar el modelo cuya reserva liberaste.

**Edición y permisos.** Submarine solo está disponible en tableros personales. Mientras está activo, las conversaciones de Codex y Claude Code tienen acceso de solo lectura a ese tablero. Usa la interfaz para ejecutar el flujo, asignar agentes, crear grupos o cambiar colores y formas.

**Desactivar Submarine.** Inicia el servidor con `AFLOW_SUBMARINE=0`. En una instalación de inicio automático, añade el valor a `EnvironmentVariables` en `~/Library/LaunchAgents/com.local.agentic-flow.plist`. Ejecuta primero `launchctl bootout gui/$(id -u)/com.local.agentic-flow` y después `bin/aflow-deploy`. Puedes añadir las demás variables de [Inicio y configuración](#inicio-y-configuración) del mismo modo.

## Piensa y ejecuta en el mismo tablero
<!-- section: 보드 하나로 생각하고 실행하기 -->

Abre **Nuevo tablero**. Escribe un tema para empezar con un tablero vacío o elige una plantilla. Puedes ordenar tus ideas y ejecutar el flujo cuando esté listo.

| Para | Qué hacer |
|---|---|
| Añadir nodos | Pulsa Tab para crear un nodo hijo o Enter para crear uno al mismo nivel. Haz doble clic en un espacio vacío para añadirlo allí. |
| Añadir entradas o salidas | Selecciona un nodo y pulsa **Añadir entrada** o **Añadir salida**. Haz doble clic en el nombre para editarlo. |
| Definir entradas y salidas | En **Propiedades**, abre **Entrada** o **Salida** e indica el nombre, la descripción y el tipo de valor. Arrastra los puertos para ordenarlos. Si borras un puerto, sus conexiones pasan al puerto contiguo. |
| Nombrar una conexión | Haz doble clic en la conexión para abrir **Nombre** y **Significado**. También puedes seleccionarla y pulsar F2, o elegir **Nombrar la conexión** en el menú contextual. Pulsa Enter o haz clic fuera para guardar. Pulsa Esc para cancelar. Las personas y la IA pueden leer su significado. |
| Ajustar conexiones | Arrastra un extremo para conectarlo a otro punto. Si arrastras el tirador de la línea, la línea se adapta al hueco más cercano en esa dirección. Haz clic derecho en el tirador para recuperar el trazado automático. |
| Agrupar | Arrastra con el botón izquierdo para seleccionar nodos y pulsa ⌘G. Los grupos también pueden tener entradas y salidas. |
| Fijar una posición | Pulsa la chincheta del nodo o grupo para fijarlo al ordenar o añadir vecinos. Si mueves el grupo, sus nodos fijados se mueven con él. |
| Ordenar | **Organizar** (⌘L) reorganiza los elementos seleccionados o todo el tablero. |
| Desarrollar ideas | En **IA**, amplía, evalúa o acota la idea seleccionada. Con un texto largo, **Dibujar** muestra el original junto con el flujo. |
| Ejecutar | En **Ejecutar**, describe el resultado y pulsa **Planificar**. También puedes asignar responsables manualmente y pulsar **Ejecutar**. Los nodos de inicio y fin se añaden automáticamente. |

Haz clic derecho para abrir el menú contextual. En el menú de una conexión puedes elegir **Confirmada** (línea continua), **Candidata** (línea discontinua) o **Referencia** (línea punteada). Las conexiones que salen de un nodo de aprobación muestran **Si se aprueba** o **Si se rechaza**. Puedes cambiar la condición en **Propiedades**. Los valores guardados siguen siendo `approved` y `rejected`. En **Propiedades**, el campo **Nombre de la conexión** muestra el nombre. Si otra persona cambia el mismo campo mientras editas, Anthill te avisa antes de guardar. Los comentarios se escriben por separado. Para desplazar el lienzo, arrastra con el botón central del ratón pulsado.

Los tableros de ejecución anteriores se abren en el mismo editor y conservan sus nodos y conexiones. Consulta la [definición del modelo de nodos](es/node-model.md).

Si preguntas por un nodo o una conexión seleccionada, la conversación guarda el elemento y su revisión. En el caso de una conexión, también guarda sus dos extremos. Al fijar la selección mantienes el foco de la conversación. El modelo también recibe el tablero y la conversación reciente.

Cambiar la selección en el lienzo conserva la referencia fijada. Usa **Cambiar a la selección actual** o **Desvincular** para cambiarla. **Volver a seleccionar** recupera el elemento de una respuesta anterior.

Abre **Propiedades → Registrar una pregunta o decisión**. Las preguntas aparecen a la izquierda. Si cambia la información de respaldo tras una decisión, puedes revisarla de nuevo. El registro conserva la decisión sin conceder permisos de ejecución.

El fondo sigue el modo claro u oscuro del escritorio. Se conservan los colores y temas elegidos. Para volver a la opción automática, haz clic en un espacio vacío y elige **Estilo → Tema → Seguir el sistema**.

La pizarra de desarrollo `npm run lab` usa el puerto 4957 y datos de prueba independientes. Con `npm start` se abre el tablero personal de este ordenador.

## Automatizaciones
<!-- section: 자동화 -->

Abre **Automatizaciones** desde la lista de la izquierda. También puedes abrir esa pantalla con el tablero ya seleccionado desde **Ejecutar → Automatizar este tablero**.

| Desencadenante | Comportamiento |
|---|---|
| A la hora programada | Elige entre todos los días, días laborables, días concretos, cada mes, cada hora, cada cierto número de minutos o una sola vez. Verás la próxima ejecución al elegir la frecuencia. |
| Al llegar un archivo nuevo a una carpeta | Entrega al tablero los archivos que lleguen tras activar la automatización. Espera 10 segundos sin cambios y omite archivos existentes, ocultos o en descarga. Si un archivo existente estaba vacío, se considera nuevo cuando recibe contenido. Solo el [propietario](#iniciar-sesión) puede elegir la carpeta. |
| Al terminar otro tablero | Usa el resultado de la ejecución más reciente en terminar en el tablero anterior. Si su ejecución se omitió, el siguiente no arranca. Los enlaces que cerrarían un ciclo están bloqueados. |

Si el tablero tiene bifurcaciones, solo se ejecuta la rama que cumple la condición. Si esa rama no tiene trabajo, la ejecución se registra como **Omitida**.

La vista **Flujo** muestra el desencadenante, el tablero y su resultado en una línea. La vista **Lista** muestra la próxima ejecución y los últimos ocho resultados. Cada dispositivo recuerda la vista elegida. En la lista puedes usar **Ejecutar ahora**, **Detener** o **Revisar**.

| Estado | Significado |
|---|---|
| En ejecución | El punto azul pulsa y aparece el paso actual. |
| Pendiente de aprobación | Hace falta una decisión humana. Pulsa **Revisar** para ver la solicitud y elige **Aprobar** o **Rechazar**. |
| Error | Se muestra la causa. Tras resolverla, **Volver a ejecutar** usa los archivos o el resultado del tablero anterior recibidos entonces. |
| Completada | La ejecución llegó al final. |
| Omitida | No había trabajo que hacer o la ejecución anterior seguía en curso. |
| Detenida | Una persona detuvo la ejecución. |
| Sin ejecutar | Todavía no ha habido ninguna ejecución. |

- **Horario perdido.** Si el Mac estaba apagado o en reposo, se ejecuta una sola vez al volver a estar disponible. Se registra la última hora programada, aunque se hayan perdido varias.
- **Ejecuciones solapadas.** Si el mismo tablero sigue en ejecución, se omite la siguiente ejecución programada y se guarda el motivo. Los archivos nuevos se acumulan para el siguiente lote, con hasta 20 archivos por lote. Si quieres procesar otra vez un archivo modificado, guárdalo con otro nombre.
- **Archivos recibidos durante una pausa.** Si llegaron con el Mac en reposo o Anthill apagado, se vuelve a esperar 10 segundos al reanudar para comprobar que se hayan terminado de escribir.
- **Interrupciones.** Anthill retoma la ejecución al volver a arrancar. Reinicia el paso de IA que estaba en curso. Si se estaba ejecutando un comando, pide a una persona que confirme su resultado. Si el mismo paso de IA se interrumpe dos veces, se detiene y registra la causa.
- **Límite de arranques automáticos.** Tras 20 arranques en una hora por archivos nuevos o por otros tableros, la automatización se desactiva y avisa. Los arranques manuales quedan fuera del recuento. Esto impide que una salida que llegue a la carpeta vigilada genere un bucle indefinido.
- **Eliminar una automatización.** El tablero que ya está en marcha sigue ejecutándose. Para detenerlo, abre el tablero. Al eliminar la automatización también se revocan sus permisos anticipados.
- **Idioma de salida.** Una automatización nueva propone el idioma de la aplicación y guarda el que elijas. Puedes cambiarlo en el formulario para las siguientes ejecuciones. La ejecución en curso conserva su idioma. Las automatizaciones antiguas sin idioma guardado usan coreano. Cambiar el idioma de la aplicación conserva el horario, la zona horaria y las condiciones guardadas.

Un comando puede usar las rutas de los archivos recibidos. Para trabajar con el contenido tal como llegó, usa la copia.

| Variables para comandos | Contenido |
|---|---|
| `{{inputs.file}}`, `{{inputs.files}}` | Rutas a las copias tomadas al recibir los archivos. Puedes mover o editar las copias y conservar los originales. |
| `{{inputs.original}}`, `{{inputs.originals}}` | Rutas a los archivos originales en la carpeta vigilada. Úsalas si necesitas mover los archivos procesados. |

### Autorizar por adelantado
<!-- section: 미리 허용 -->

Los pasos de aprobación y los comandos también piden confirmación al ejecutarse automáticamente. Abre la automatización y activa **Autorizar por adelantado** para cada paso que elijas en **Pasos que requieren aprobación**. Revisa el comando, la carpeta de trabajo, los archivos comprobados y lo que se hará a continuación. Solo el [propietario](#iniciar-sesión) puede activar esa autorización y debe [confirmar su identidad](#dispositivos-de-aprobación) cada vez.

Los comandos autorizados con **Permitir siempre este comando** en el tablero también se ejecutan sin pedir otro permiso en la automatización.

Cada permiso anticipado se aplica a ese contenido y a esa automatización. Los pasos que envían datos fuera del Mac se indican en la revisión.

- **Cambios que invalidan el permiso.** Anthill vuelve a preguntar si cambia el comando, el script o la carpeta de trabajo. En los pasos de aprobación, también pregunta si cambia el tramo hasta la siguiente aprobación. La ruta que se tomaría al rechazar queda fuera de esta comprobación.
- **Historial de permisos.** Al invalidar un permiso, Anthill indica qué cambió. Si recuperas el contenido autorizado, recuperas ese permiso. Pulsa **Quitar autorización anterior** para volver a pedirlo aunque recuperes la versión anterior.
- Si cambias los valores de entrada, el tipo de activador, la carpeta vigilada o el tablero vigilado, se anulan todas las autorizaciones anticipadas de esa automatización. Esto también se aplica a las ejecuciones en curso. Si solo cambias la hora o la repetición, se mantienen.
- Si un invitado aprueba un resultado durante una ejecución, Anthill vuelve a pedir permiso al propietario incluso para los pasos ya autorizados por adelantado.
- No puedes autorizar por adelantado los comandos cuyo código o cuyos nombres de opciones cambian en cada ejecución.
- Si un valor insertado indica una opción que empieza por `-` o un archivo como `@nombre`, Anthill vuelve a pedir aprobación aunque el paso esté autorizado.

La comprobación cubre los programas y scripts que se ejecutan. Los archivos que carga el propio script quedan fuera de esa comprobación.

### Recibir notificaciones
<!-- section: 알림 받기 -->

En **Automatizaciones → Notificaciones**, activa **Notificaciones en este dispositivo**. Los avisos de aprobación y problemas quedan activados para ese dispositivo. Los de finalización se activan en cada automatización. Pulsa un aviso para abrir la automatización correspondiente. Puedes usar **Enviar una notificación de prueba** y quitar un registro de dispositivo desde la misma pantalla.

Cada dispositivo recibe los avisos en el último idioma de la aplicación guardado para su registro. Los registros antiguos sin idioma usan coreano. El idioma de estos avisos es independiente del idioma de los resultados programados.

| Dispositivo | Cómo activarlas |
|---|---|
| Mac | Abre Anthill en Safari, Chrome o Firefox y concede el permiso de notificaciones. |
| iPhone o iPad | Con iOS 16.4 o posterior, abre Anthill en Safari y pulsa **Compartir → Añadir a pantalla de inicio**. Abre Anthill desde la pantalla de inicio y activa los avisos allí. |
| Otro dispositivo | Abre la dirección HTTPS que hayas configurado con Tailscale. |

Si falla la red, Anthill vuelve a intentar el envío durante cuatro horas. Si aparece un aviso más reciente, envía ese. Omite el aviso si ya se resolvió el problema o se borró el tablero.

Los avisos pasan por los servidores de notificaciones de Apple, Google, Mozilla o Microsoft. El nombre del tablero y su estado se cifran en el Mac que ejecuta Anthill y solo se descifran en el dispositivo receptor.

## Ejecutar tableros en otro Mac
<!-- section: 다른 Mac에서 보드 실행하기 -->

Actualiza Anthill en el Mac que ejecuta el tablero antes de usar automatizaciones o iniciar una ejecución en otro idioma que no sea coreano. Las versiones anteriores pueden terminar trabajos ya iniciados y aceptar ejecuciones manuales en coreano. Para usar ese Mac como [dispositivo de aprobación](#dispositivos-de-aprobación), necesitas la versión 1.9.0 o posterior.

El Mac servidor guarda los tableros. Puedes elegir qué Mac ejecuta cada tablero. Con un servidor siempre encendido, los tableros asignados al servidor siguen su horario aunque cierres el portátil. Asigna al portátil los que necesiten sus carpetas o sesiones de IA. Si no añades otros Mac, el servidor ejecuta todos los tableros.

### Abrir el servidor desde otro Mac
<!-- section: 서버를 다른 Mac에서 열리게 하기 -->

Instala [Tailscale](https://tailscale.com) en ambos Mac e inicia sesión en la misma tailnet. En el Mac servidor, sigue estos pasos.

1. Ejecuta `tailscale serve --bg --https=4848 http://127.0.0.1:4848`. Si el comando `tailscale` no está disponible, usa `/Applications/Tailscale.app/Contents/MacOS/Tailscale` en su lugar. Evita `funnel`, que publica el servicio en Internet.
2. Configura `AFLOW_TAILNET_ORIGIN` con la dirección del servidor, con el formato `https://nombre.ts.net:4848`.
3. Para limitar el acceso, pon en `AFLOW_TAILNET_USERS` los correos de inicio de sesión de Tailscale, separados por comas. Solo podrán acceder los dispositivos de esas personas. Sin esa lista, cualquiera que haya iniciado sesión en la misma tailnet puede acceder a los tableros personales. Consulta las [reglas de acceso](#iniciar-sesión) para las cuentas de Google y las invitaciones.

Para definir estas variables en un servidor de inicio automático, sigue el mismo procedimiento que en [Desactivar Submarine](#submarine).

### Añadir un Mac
<!-- section: Mac 추가하기 -->

Inicia sesión como [propietario](#iniciar-sesión). Ambos Mac deben usar la cuenta de Tailscale del propietario. Añade solo tus propios Mac, ya que cada uno guarda una copia diaria de todos los tableros y archivos.

1. Descarga Anthill en el Mac que vas a añadir.
2. En el servidor, abre **Ajustes → Conexiones → Mac de ejecución** y pulsa **Añadir Mac**. Abre en Terminal la carpeta descargada en el nuevo Mac y pega el comando que muestra Anthill. Ese comando instala lo necesario y conecta el Mac.

Cuando se conecte, el Mac aparecerá en el diagrama con su nombre de equipo. Puedes cambiarlo en la misma pantalla. Anthill se inicia en ese Mac al abrir sesión en macOS. Abre los tableros desde la dirección del servidor, ya que el Mac añadido no tiene una interfaz propia.

| Comando | Qué hace |
|---|---|
| `bin/aflow-machine join <dirección-del-servidor>` | Conecta el Mac y configura el inicio automático. Si ya está conectado, actualiza la versión. Añade `--new` para registrarlo como un Mac nuevo. |
| `bin/aflow-machine status` | Consulta si el servicio está activo y muestra las entradas recientes del registro. |
| `bin/aflow-machine leave` | Detiene el servicio y elimina la conexión local. La carpeta de datos y la entrada en el servidor se conservan. Quita ese Mac también desde **Ajustes → Conexiones → Mac de ejecución** en el servidor. |

Un Mac dedicado a ejecutar tableros no se actualiza por sí solo. Tras actualizar el servidor, actualiza el repositorio en ese Mac, ejecuta `npm install` y repite `join`.

### Elegir el Mac que ejecuta el tablero
<!-- section: 실행할 곳 고르기 -->

Al añadir otro Mac, el [propietario](#iniciar-sesión) verá **Ejecutar en** en la pestaña **Ejecutar** del tablero. Si no hay otro Mac, el servidor ejecuta el tablero. Espera a que termine la ejecución antes de moverlo.

- **Modelos y comandos.** Se usan los modelos, las sesiones de IA y los skills del Mac elegido. Los comandos también se ejecutan allí.
- **Carpetas vinculadas.** El tablero se ejecuta en el Mac que tiene su carpeta. En **Conectar una carpeta del Mac**, selecciona primero **Mac donde está la carpeta**. Para mover un tablero vinculado, desvincula primero la carpeta.
- **Automatizaciones por carpeta.** Vigilan la carpeta del Mac asignado. Si mueves el tablero a otro Mac, se desactivan y Anthill indica la causa. Selecciona una carpeta en el nuevo Mac.
- **Equipo de ejecución.** La lista izquierda identifica el equipo con un icono de portátil, escritorio o nube. Si el tablero se ejecuta en otro Mac, también muestra su nombre e indica si está desconectado. **Automatizaciones** también muestra el Mac asignado y su estado.
- **Equipo de almacenamiento.** El equipo que aloja los tableros aparece abajo a la izquierda.

### Si el Mac se desconecta o se apaga
<!-- section: 연결이 끊기거나 꺼지면 -->

| Situación | Qué ocurre |
|---|---|
| Se pierde la conexión con el servidor durante una ejecución | El Mac asignado sigue trabajando. Envía al servidor los resultados acumulados cuando se reconecta. Esto también se aplica si se reinicia el servidor. |
| El Mac asignado está apagado a la hora programada | El tablero queda **En espera de inicio**. Cuando el Mac vuelve a estar disponible, el tablero se ejecuta una sola vez. Los tableros asignados al servidor se ejecutan a su hora. |
| El Mac asignado se apaga durante una ejecución | El trabajo continúa al volver a arrancar. Un paso de IA se repite desde el principio. Si había un comando en curso, Anthill pide a una persona que compruebe el resultado antes de seguir. |
| Pides detener una ejecución en un Mac apagado | Queda en estado **Deteniendo** hasta que el Mac vuelva a estar disponible. Si aún no había empezado, se detiene de inmediato. |
| Intentas ejecutar de inmediato o aprobar un paso en un Mac apagado | Anthill rechaza la solicitud e indica el motivo. |
| Quitas el Mac desde Ajustes | Las ejecuciones que tenía a cargo terminan como fallidas. Se desvinculan las carpetas y el servidor queda a cargo de los tableros. Si el Mac estaba desconectado al quitarlo, puede continuar los pasos en curso hasta que vuelva a conectarse. |

**Antes de restaurar datos de un Mac de ejecución.** Quita primero ese Mac desde **Ajustes**. Restaurar una copia antigua de su carpeta de datos mientras sigue asignado puede repetir comandos externos que ya se enviaron.

Tras reiniciar un Mac, Anthill arranca cuando se abre sesión. Si usa FileVault, una persona debe iniciar sesión después de volver a encenderlo.

### Copias de seguridad y restauración
<!-- section: 백업과 되살리기 -->

Cada Mac añadido recibe una vez al día una copia de los tableros y archivos del servidor. La guarda en `~/.local/share/agentic-flow-machine/data/backup`. Conserva los últimos 14 días de tableros en carpetas por fecha. Los archivos y las imágenes se guardan junto a ellas, en `files` e `images`. Para restaurar, conserva juntas la carpeta de la fecha y las carpetas `files` e `images`. Si el número de tableros cae por debajo de la mitad del respaldo anterior, Anthill conserva las copias antiguas. Esta copia diaria requiere que hayas añadido al menos un Mac.

Sustituye los dos parámetros por la carpeta de la fecha que quieres recuperar y una carpeta de destino vacía o que aún no exista.

```sh
bin/aflow-restore <carpeta-de-la-fecha> <carpeta-nueva-de-datos>
```

- **Datos.** La restauración escribe en la carpeta nueva y conserva los datos originales. Detén la instancia de Anthill que esté abierta, define `AFLOW_DATA` con la carpeta nueva y vuelve a iniciarla.
- **Ejecuciones.** Las ejecuciones que estaban en marcha al hacer la copia se cancelan para evitar duplicados.
- **Automatizaciones.** Quedan desactivadas. Con `--keep-automations`, las automatizaciones activas por horario o por otro tablero se reanudan a partir de ese momento. Las que vigilan carpetas quedan desactivadas. Se omiten las ejecuciones programadas que quedaron pendientes.
- **Notificaciones.** Vuelve a activarlas en cada móvil y Mac.
- Vuelve a registrar el Mac que guarda los tableros como [dispositivo de aprobación](#dispositivos-de-aprobación). Los demás Mac y móviles siguen registrados.

## Primeros pasos
<!-- section: 처음 쓸 때 -->

Abre la ayuda con **?**, arriba a la derecha. También puedes abrirla desde **Nuevo tablero → Tutorial**.

| Pestaña | Qué puedes hacer |
|---|---|
| Preguntar | Explica qué quieres hacer. La IA conectada indica dónde encontrar la función o qué alternativa hay. Usa **Mi modelo** en **Ajustes**. La consulta envía la pregunta, la conversación anterior y la guía de uso. El contenido del tablero queda fuera. |
| Tutorial | Practica con un tablero de ejemplo. Puedes empezar por cualquier paso y probar la creación de nodos, los nombres, la configuración, la ejecución, la aprobación, los comentarios y el historial. El tutorial usa ejemplos preparados sin llamar a la IA. |
| Qué puedes hacer | Encuentra las funciones principales y dónde se usan. |
| Atajos | Consulta los controles del teclado y el ratón. |
| Comprobar conexiones | Comprueba la instalación y el inicio de sesión de Codex, Claude Code, Grok y OpenCodex en el Mac. Basta con tener uno de los tres primeros listo. OpenCodex es opcional. Si falta algo, la ayuda muestra los comandos. **Registrar** añade el MCP y la habilidad de Anthill a la configuración de usuario de Codex, Claude Code y Grok Build. La configuración que añadiste por tu cuenta se conserva. Si la colaboración está activada, la pantalla muestra el comando de terminal que usa la clave de invitación. |

Los editores invitados ven **Qué puedes hacer** y **Atajos**. Una instalación nueva empieza sin tableros.

Para borrar uno, abre su menú **⋯** en la lista de la izquierda y elige **Eliminar tablero**. La eliminación borra también nodos, comentarios, conversaciones e historial de ejecución. Anthill pide confirmación porque la acción es irreversible.

Abajo a la izquierda aparecen la versión y el estado de conexión. El texto en un tono neutro indica conexión. El amarillo indica conexión o sincronización en curso. El rojo indica desconexión. Arriba a la derecha, el punto del icono de usuario usa verde, amarillo y rojo para indicar conexión, conexión en curso y desconexión.

## Reglas de trabajo y comprobación de sesiones
<!-- section: 운영 규칙과 세션 대조 -->

En la barra izquierda, pulsa **Conectar una carpeta del Mac** para acceder a las reglas y al mapa de trabajo. El nombre del tablero en la lista abre el editor. **Reglas del proyecto** abre un lienzo de solo lectura con el mismo tema. **Editar tablero** vuelve a los nodos y conexiones guardados.

1. Elige Codex o Claude Code. Selecciona un documento y una sección, o busca una regla.
2. Selecciona una sesión a la izquierda. Pulsa una regla o un enlace para ver el fragmento original y la información que lo respalda.
3. Usa **Solo reglas con actividad relacionada** para acotar la comparación. **Traza de actividad** muestra las llamadas y sus resultados en el orden del registro.

Las flechas discontinuas indican el orden de los puntos numerados de una sección. Las líneas discontinuas entre un documento y sus puntos indican que el documento los contiene.

| Herramienta | Instrucciones globales | Raíz del proyecto |
|---|---|---|
| Codex | `~/.codex/AGENTS.md`, `AGENTS.override.md` | `AGENTS.md`, `AGENTS.override.md`, `PROJECT.md` |
| Claude Code | `~/.claude/CLAUDE.md` | `CLAUDE.md`, `.claude/CLAUDE.md`, `PROJECT.md` |

Si `CODEX_HOME` o `CLAUDE_CONFIG_DIR` contiene una ruta absoluta, Anthill lee allí las instrucciones globales. La búsqueda se limita a las ubicaciones indicadas. Comprueba por separado qué documentos y revisiones recibió realmente cada sesión.

Anthill contrasta las reglas actuales con el registro disponible. Por ejemplo, marca como «Conforme» una regla que pide ejecutar `npm test` si encuentra la llamada y su resultado correcto. Si el registro muestra una llamada a una herramienta expresamente prohibida, la señala como «No conforme». La comprobación refleja el registro disponible y deja por determinar el cumplimiento de las instrucciones que recibió la sesión en su momento.

Las reglas de una herramienta se identifican con `[Codex]` o `[Claude Code]`. Si la condición es ambigua o faltan datos, la comprobación queda sin resolver. Los nombres de herramientas en ejemplos de código y los roles de tareas delegadas solo sirven de referencia.

La comprobación requiere un proyecto conectado con permisos del propietario. Lee hasta 128 KiB por archivo de instrucciones y hasta 120 candidatos. Para cada sesión muestra hasta 120 registros de los últimos 8 MiB.

Si empieza a leer en mitad de un registro grande, Anthill indica la posición en bytes. Omite los tramos cuya carpeta no puede identificar. La comprobación se hace localmente sin consultar un modelo.

## Enlazar otro tablero
<!-- section: 다른 보드 링크 -->

Reutiliza un tablero dentro de otro. El tablero enlazado aparece como un grupo y refleja los cambios del original.

| Para | Qué hacer |
|---|---|
| Insertar | Arrastra un tablero desde la lista al lienzo. También puedes hacer clic derecho en el fondo y elegir **Enlace al tablero**. |
| Editar el original | Haz clic derecho en el enlace y pulsa **Editar original**. Los cambios se guardan en el original y se reflejan donde esté enlazado. |
| Mover, plegar y conectar | Trátalo como un grupo. Si arrastras un elemento del interior, se mueve el grupo enlazado entero. |
| Quitar | Haz clic derecho y pulsa **Quitar vínculo**. El tablero original se conserva. |

Los tableros enlazados tienen un borde exterior discontinuo, otro interior continuo y un icono de enlace. Si el original no está disponible, el borde se vuelve naranja y aparece el motivo. Los enlaces que formarían ciclos están bloqueados.

Al ejecutar el tablero, se ejecutan también los pasos del original en la carpeta del Mac asociada al tablero que contiene el enlace. La pestaña **IA**, Submarine y los editores invitados quedan sin acceso al título y al contenido del original.

## Hacer referencia a otro tablero
<!-- section: 다른 보드 참조 -->

Usa una referencia para dejar constancia del origen sin insertar el tablero.

**Propiedades → Referenciar otro tablero** guarda el título de origen, la revisión y los identificadores del tablero y del nodo. Los comandos de ejecución permanecen en el tablero original.

La referencia se guarda como metadatos en la descripción y se distingue del texto en el editor. **Abrir nodo original** lleva a la revisión actual del tablero.

**Añadir el tablero completo como un nodo** permite enlazar un tablero de otro proyecto como una sola pieza. Al seleccionarla verás el título actual y el número de nodos. Usa **Abrir el tablero original** y el control de regreso para ir de uno a otro. Sus pasos internos quedan fuera de la ejecución automática.

## Mapa de trabajo
<!-- section: 작업 지도 -->

En **Mapa de trabajo**, dentro del proyecto, puedes seguir el historial de conversaciones y decisiones. **Cómo usar el mapa** explica las dos vistas.

Cuando todavía no hay registros, se abre **Mapa de sesiones**. Muestra la actividad de Codex y Claude Code en la carpeta conectada. Busca por título o selecciona una conversación para ver la actividad reciente y los registros relacionados.

Las conexiones enlazan sesiones principales y tareas delegadas identificadas dentro del mismo proyecto. Las conversaciones independientes aparecen aparte. «Respuesta recibida» refleja el estado de la última actividad.

Se utilizan los títulos que registran Codex y Claude Code. Si una tarea delegada carece de título, se muestra su rol o alias. Si faltan ambos, aparece un identificador corto.

En un proyecto con registros se abre primero **Registros de trabajo**. Anota las decisiones importantes y la información que las respalda. El mapa solo registra las decisiones que introduces.

1. Selecciona una sesión y pulsa **Registrar esta sesión**. Se completan el título, el origen y las sesiones relacionadas. Para registrar algo sin una sesión, pulsa **Añadir registro** en la parte superior.
2. Escribe la decisión y el motivo. Pulsa **Guardar registro**. En el registro siguiente, elige **Vincular registros anteriores** y guarda para añadir una flecha al mapa.
3. Usa **Empezar desde el principio** para revisar los sucesos uno por uno. **Volver al más reciente** selecciona el último registro pendiente o, si todos están completos, el último registrado.
4. Usa **Cronología** para buscar una palabra o un número. **Copiar este contexto** lleva el resumen del elemento seleccionado a una conversación.

**Editar tablero** vuelve al lienzo. El registro de trabajo no cambia los nodos de ejecución ni el estado de las aprobaciones.

Necesitas permisos del propietario para leer y editar los registros. Si desconectas la carpeta, puedes recuperar su historial volviendo a conectar la misma ruta.

## Proyectos y edición rápida
<!-- section: 프로젝트와 빠른 편집 -->

En la izquierda, abre **Conectar una carpeta del Mac**. Si has añadido otros Mac, selecciona **Mac donde está la carpeta**. Solo el [propietario](#iniciar-sesión) puede conectar una carpeta. En el selector, elige un proyecto de Codex o Claude Code. Cada carpeta aparece una sola vez. La primera conexión crea un tablero predeterminado y abre las reglas de trabajo.

Al ejecutar un tablero conectado, la IA lee los archivos en esa carpeta y los comandos aprobados se ejecutan allí. Los tableros sin carpeta usan la carpeta de la aplicación. Si cambias de carpeta, Anthill vuelve a preguntar por los comandos permitidos de forma permanente. Si la carpeta deja de estar disponible, el paso se detiene y muestra el motivo. Mientras se ejecuta un tablero, su carpeta vinculada no se puede cambiar.

Los proyectos que ya has conectado conservan sus tableros. Si un proyecto no aparece, selecciona **Elegir otra carpeta** para buscarlo en el Mac.

Pulsa **Nuevo proyecto** encima de la lista de tableros para crear un proyecto sin carpeta. Para agrupar tableros existentes, pulsa **Seleccionar**, elige los tableros y pulsa **Agrupar en un proyecto**. **Agrupar tableros** abre la misma pantalla cuando aún no hay proyectos. Escribe el nombre de uno nuevo o elige uno existente. Cada tablero conserva su contenido por separado.

**Nuevo tablero** añade un tablero al proyecto actual. En **Ajustes del tablero**, puedes mover uno existente o cambiar el predeterminado. Se da prioridad a la configuración del proyecto anidado más específico. Si quitas el tablero predeterminado de una carpeta, las sesiones nuevas quedan sin selección automática.

El servidor local guarda los cambios aunque cierres el navegador. Anthill cuenta la actividad por sesión a partir de los registros de Codex y Claude Code del proyecto. También guarda el tipo y la hora de las últimas 12 actividades. La base de datos de actividad excluye el texto y los argumentos de herramientas. No se cuentan los registros de más de 4 MiB ni los que carecen de archivo original.

La primera conexión puede tardar porque los archivos históricos se leen por partes. Al desconectar un proyecto se deja de vigilar su carpeta. Si el proyecto superior sigue conectado, se aplica su ámbito.

El conector MCP pasa la carpeta inicial en `AFLOW_PROJECT`. Si el cliente arranca siempre en la misma ubicación, define esta variable en la configuración MCP del proyecto. Si una sesión ya está abierta, vuelve a conectar MCP para ver las herramientas nuevas.

- **Añadir desde la pestaña IA.** Escribe `/nodo Revisión` para añadir un nodo respecto al elemento que tengas seleccionado. El alias en coreano <code>/&#45432;&#46300;</code> también funciona. Sin selección se crea un nodo independiente. Cuando la petición es clara, antes de enviarla se indica que el nodo se añadirá directamente.
- **Editar desde MCP.** `node_add` comprueba la ubicación y conecta el nodo en una operación. `quick_edit` cambia el título, la descripción o el responsable. Si la ubicación no está clara, indica el ID del nodo o de la conexión.
- **Vincular servicios.** Describe en el nodo lo que debe hacerse. Los permisos para acceder al servicio externo se configuran en el propio servicio.

## Autoría e historial
<!-- section: 만든 사람과 이력 -->

Selecciona un nodo o una conexión para consultar su autor y su última modificación en **Propiedades**. **Nodos conectados** muestra los nodos anteriores y siguientes y permite saltar a ellos. **Historial de cambios** muestra quién cambió qué en hasta 200 cambios recientes. De los movimientos que solo alteran la posición se guarda el recuento.

Los cambios en la interfaz se registran con el nombre de la cuenta activa. Durante la colaboración, los cambios del propietario se registran como «Propietario». El [propietario](#iniciar-sesión) activa **Chat → Colaborar con otras personas** y emite una clave de invitación por persona. Debe [confirmar su identidad](#dispositivos-de-aprobación) al activar la colaboración y al emitir una clave. Mientras el servidor esté en modo compartido, solo el propietario y las personas con una clave de invitación pueden abrir sus tableros. Cada invitado ve el historial desde su invitación. La edición mediante invitación desde otro Mac todavía no está disponible.

Durante la colaboración, las conversaciones de Codex, Claude Code y Grok también necesitan una clave de invitación. Esa clave permite editar y comentar el tablero al que se dio acceso. No permite crear ni ejecutar tableros ni escuchar el chat web.

Para dejar de compartir, desactiva la colaboración en todos los tableros y elige **Volver al modo personal** en **Chat**. Solo puede hacerlo el propietario. Las claves emitidas se revocan de forma permanente. Las conversaciones se conservan y vuelven a aparecer si activas la colaboración. Vuelve a registrar en **Comprobar conexiones** los programas que se registraron con una clave de invitación.

## Ver un tablero junto con un chat
<!-- section: 대화와 함께 보기 -->

Los chats de Codex, Claude Code y Grok pueden dibujar tableros y ver los cambios que hagas. Primero, [conecta los agentes](#conectar-agentes). Si las herramientas no aparecen en un chat que ya tenías abierto, vuelve a conectar MCP.

### Bocetos de chats
<!-- section: 대화 그림 -->

Cuando una conversación tiene varias ramas o pasos, el chat pregunta una vez: «¿Quieres que te lo dibuje en Anthill?». Si dices que no, no vuelve a preguntar en ese chat. Puedes desactivarlo en **Ajustes → Conexiones → Permitir que el chat sugiera un diagrama**. Aun así, puedes pedirle que dibuje.

| Qué quieres hacer | Cómo hacerlo |
|---|---|
| Ver bocetos | Elige un chat en **Bocetos de chats**, en la lista de la izquierda. Los bocetos de cada chat se agrupan. Pasa de página en la barra superior. |
| Conservar un boceto | Pulsa **Conservar** en la barra superior. Puedes añadirlo a un proyecto directamente. También se conserva si lo mueves a un proyecto, lo fijas o lo enlazas desde otro tablero. |
| Borrar bocetos | Abre ⋯ en la barra superior y elige **Borrar los bocetos de este chat**. Los tableros que conservaste se mantienen. |

Puedes ver y editar los bocetos que aún no has conservado. Consérvalos para ejecutarlos, automatizarlos, compartirlos o conectarlos a una carpeta del Mac. Los cuadernos que no abras en 30 días quedan recogidos en **Cuadernos anteriores** y no se borran.

### Colaborar
<!-- section: 함께 보기 -->

Pulsa **Colaborar** en la parte superior y copia el texto de conexión en el chat. También puedes decirle: «Veamos este tablero juntos».

- Si cambias una conexión, un paso, un responsable o un texto, el chat explica qué significa el cambio y a qué afecta. Después te pregunta si quieres continuar. Si solo cambias la posición, el tamaño o el color, o si pliegas algo, no interviene.
- El chat recibe un aviso 5 segundos después del último cambio. Si sigues editando, recibe un aviso por minuto. Si deshaces los cambios y vuelves al estado anterior, no recibe ningún aviso.
- Arriba a la derecha aparecen los programas que siguen el tablero. Pulsa uno para ver **Dejar de seguir**.
- Si el mismo chat dibuja un boceto nuevo, la vista pasa a esa página.
- El aviso que recibe el chat solo incluye los ID de los elementos que cambiaron. El chat lee el tablero para comprobar el contenido.
- Mientras esté activada la colaboración, el chat no interviene por su cuenta. Lee los cambios la próxima vez que le escribas.

En Claude Code y Grok los avisos llegan mediante `anthill watch`, que inicia el chat. En Codex llegan mediante `codex queue`.

### Leer el tablero con herramientas
<!-- section: 도구로 읽기 -->

- `board_sync(flow_id)` guarda la estructura inicial por chat. En las llamadas siguientes devuelve las filas modificadas y los ID de los elementos borrados. El texto de los nodos y las conexiones se limita a 320 caracteres. Las huellas indican cambios de comandos y esquemas de salida. Consulta los detalles con `flow_get`. Añade `follow: true` para seguir el tablero.
- Añade `sketch: true` a `flow_create` para crear un boceto de chat.
- Usa `point` para señalar un elemento del lienzo. Con `wait_s` puedes esperar cambios durante un máximo de 120 segundos. Los programas compatibles con suscripciones se suscriben a `anthill://board/{flow_id}`.
- `flow_edit` y `flow_apply_ops` requieren el `base_rev` actual. Si la revisión no coincide, el servidor devuelve 409.
- Usa `board_leave` para cerrar la conexión. Los chats sin suscripción caducan si pasan 15 minutos sin hacer una llamada. Cada chat puede conectarse a un máximo de 8 tableros.

También puedes empezar con **Crear un tablero a partir de una conversación** en la pestaña **IA**. Prepara la solicitud con los mensajes seleccionados o con una conversación que hayas pegado. Revísala antes de enviarla y consulta la vista previa de la propuesta antes de aplicarla.

Para mantener la compatibilidad con las instalaciones existentes, el servidor MCP y la habilidad conservan el nombre `agentic-flow`. Los scripts conservan los nombres que empiezan por `aflow-*`.

## Inicio y configuración
<!-- section: 켜기 -->

Necesitas Node 22.13 o posterior. Comprueba la versión con `node --version`. Si aún no tienes Node, instálalo desde [nodejs.org](https://nodejs.org).

Instala y compila la interfaz desde la raíz del repositorio.

```sh
# Ejecuta estos comandos desde la raíz del repositorio.
npm install
npm run build
```

Para los arranques siguientes, basta con iniciar el servidor.

```sh
./scripts/aflow-server
```

`npm start` tiene el mismo efecto. Si prefieres iniciar Anthill al abrir sesión, ejecuta `bin/aflow-deploy` después de `npm run build`. La aplicación se copia a `~/.local/share/agentic-flow/app` y se crea el elemento de inicio de macOS si aún no existe. Detén antes la instancia de Anthill que tengas abierta.

En el primer inicio, el instalador copia los tableros y archivos existentes a `~/.local/share/agentic-flow/data`. Los originales se conservan. Si la carpeta de destino ya contiene tableros, también se conservan. Después puedes [recibir actualizaciones automáticamente](#actualizaciones).

Si la instalación se interrumpe, comprueba el mensaje de Terminal.

- **Node no disponible.** Comprueba la versión con `node --version` o indica la ruta al binario en `AFLOW_NODE`.
- **Interfaz sin compilar.** Ejecuta `npm run build` desde la raíz del repositorio y vuelve a intentarlo.
- **Puerto 4848 ocupado o tableros en uso.** Si abriste Anthill en Terminal, detén esa instancia con Control+C antes de volver a instalar.
- **Aplicación copiada sin inicio.** Consulta `~/Library/Logs/agentic-flow.log`.

En los comandos de instalación, `AFLOW_LOCALE` tiene prioridad sobre el idioma de Terminal. Por ejemplo, usa `AFLOW_LOCALE=es bin/aflow-deploy` para ver los mensajes en español. Este ajuste es independiente del idioma de la aplicación.

Para desactivar el inicio automático, ejecuta `launchctl bootout gui/$(id -u)/com.local.agentic-flow` y elimina `~/Library/LaunchAgents/com.local.agentic-flow.plist`. Los tableros se conservan.

### Iniciar sesión
<!-- section: 로그인 -->

Al abrir Anthill, aparece una pantalla de inicio de sesión. Tras 90 días sin usarlo, vuelve a iniciar sesión.

- **Continuar con Google**. Usa tu cuenta de Google. Quien instala Anthill no tiene que registrarlo en Google.
- **Continuar como [nombre]**. Entra con un clic con la cuenta de macOS en el Mac servidor o con la cuenta de Tailscale de tu dispositivo.

Solo el propietario puede elegir el Mac de ejecución, conectar carpetas, aprobar comandos, autorizar pasos por adelantado y compartir tableros. Anthill identifica al propietario por este orden.

1. Los correos indicados en `AFLOW_OWNERS`.
2. La cuenta de Tailscale del Mac servidor si se ha configurado `AFLOW_TAILNET_ORIGIN`.
3. La primera cuenta de Google que inicie sesión en el Mac servidor si no se aplica ninguno de los criterios anteriores.

La opción de continuar con la cuenta del dispositivo en el Mac servidor siempre otorga acceso de propietario. Las demás cuentas de Google pueden entrar si figuran en `AFLOW_TAILNET_USERS`. Si no hay lista, solo pueden entrar desde dispositivos de la misma tailnet. En modo compartido, los invitados pulsan **Tengo una invitación**, introducen su clave de invitación y eligen **Unirse**.

Para cerrar sesión, abre tu perfil arriba a la derecha o ve a **Ajustes → Cuenta** y elige **Cerrar sesión**.

El inicio de sesión con Google pasa por `https://anthill-login.vercel.app`. El servicio reenvía al Anthill de origen el nombre, el correo y la URL de la foto que facilita Google. No conserva esos datos ni recibe el contenido de los tableros. En el primer inicio de sesión desde una dirección de Anthill, confirma que la dirección sea correcta. Para alojar este servicio tú mismo, consulta el [servidor de inicio de sesión](es/login.md) y configura su URL en `AFLOW_LOGIN_URL`.

### Dispositivos de aprobación
<!-- section: 승인 기기 -->

Cada vez que apruebas un comando, confirmas tu identidad en un dispositivo registrado. En el Mac aparece una ventana de Touch ID y en el móvil se usa una llave de acceso. Si el Mac no tiene Touch ID, te pide su contraseña.

| Acción | Confirmación de identidad |
|---|---|
| Aprobar un comando, elegir **Permitir siempre este comando**, usar **Autorizar por adelantado** en una automatización, activar la colaboración, emitir una clave de invitación o añadir o quitar un dispositivo de aprobación | Cada vez |
| Aprobar un resultado | Una vez cada 12 horas por pantalla. Si no hay dispositivos de aprobación registrados, no se pide confirmación. |
| Ejecutar un comando permitido siempre o una automatización autorizada por adelantado | No se pide confirmación |

Registra un dispositivo la primera vez que apruebes un comando. También puedes añadir o quitar dispositivos en **Ajustes → Cuenta → Dispositivos de aprobación**.

- Registra el primer dispositivo en el Mac que guarda los tableros. Durante los 15 minutos siguientes al primer inicio de 1.9.0, también puedes registrarlo desde otro Mac que ya esté conectado.
- Fuera de ese plazo, confirma tu identidad en un dispositivo registrado para añadir otro. Si no tienes un dispositivo para confirmar, ejecuta `anthill confirm open` en el Mac que guarda los tableros. Tienes 15 minutos para registrar un dispositivo. Después, revisa la lista.
- La ventana de Touch ID necesita las herramientas de línea de comandos de Xcode. Si faltan, Anthill muestra el comando para instalarlas.
- Para registrar el móvil, abre Anthill en él mediante su [dirección de Tailscale](#abrir-el-servidor-desde-otro-mac).

Aunque otro programa imite las peticiones del navegador, necesita esta confirmación para aprobar comandos. La confirmación tiene límites.

- No impide que los programas que se ejecutan con el mismo usuario del Mac modifiquen el código o los datos de Anthill. Un programa que lea el archivo de la clave de conexión puede hacerse pasar por ese Mac o mostrar una ventana con otro texto.
- La ventana de aprobación de resultados por sí sola no indica quién la abrió. Esa confirmación no ejecuta ningún comando.
- Lee el texto de la ventana y usa la huella solo si coincide con lo que pediste.

### Actualizaciones
<!-- section: 업데이트 -->

Si usas el inicio automático, Anthill comprueba cada hora la rama `main` del repositorio. Cuando hay una versión nueva, la descarga y prepara en segundo plano. Después comprueba que pueda arrancar. Pulsa **Nueva versión → Reiniciar ahora** para activarla. Para buscarla en ese momento, abre **Ajustes → Actualizaciones → Comprobar ahora**.

- **Comprobación previa.** Anthill abre una copia de los tableros en la versión nueva. Si no puede abrirla, conserva la versión en uso.
- **Copia de los datos.** Justo antes del cambio, se copian los datos a `~/.local/share/agentic-flow/update/data-before`. Solo se conserva la última copia.
- **Recuperación.** Tras cuatro intentos de inicio fallidos seguidos, Anthill inicia la versión anterior. Los datos permanecen como están. Si necesitas restaurarlos, detén el servidor y copia el contenido de `data-before` a `data`.
- **Trabajo pendiente.** Guarda las ediciones antes de reiniciar. Si hay texto sin guardar o sin enviar, la aplicación te pide que lo revises primero. Si hay tableros activos, revisa el aviso antes de pulsar **Interrumpir y reiniciar**. Al volver a arrancar, los pasos de IA que estaban en curso se repiten desde el principio. Si se estaba ejecutando un comando, confirma su resultado para continuar.
- **Acceso al repositorio.** Git necesita una sesión de GitHub con permiso de lectura del repositorio.
- **Instalaciones con cambios locales.** El actualizador conserva una instalación con cambios sin confirmar o con commits ajenos a `main`. Para reactivar las actualizaciones tras integrar los cambios en `main`, vuelve a ejecutar `bin/aflow-deploy`.
- **Arranque manual.** El actualizador no sustituye una instancia iniciada con `npm start`. Si quieres desactivar la búsqueda en el inicio automático, añade `AFLOW_UPDATE=0` a su configuración. Se mantiene la versión que estabas usando.

[Abre Anthill](http://127.0.0.1:4848/) para editar un tablero personal. Si abres otra pestaña, se cargan las ideas y el flujo de trabajo. En los comentarios y el chat puedes nombrar un destinatario con `@`. El mensaje se envía al modelo al pulsar el botón del agente, por ejemplo **Pedir respuesta a Codex**.

En **Ajustes → Modelos → Modelos para menciones**, elige qué modelo responde. De forma predeterminada, @Codex usa `gpt-6.1-terra`, @Claude usa `opus` y @Grok usa el modelo predeterminado de Grok CLI. Si `gpt-6.1-terra` no está en la lista de Codex, @Codex usa el modelo predeterminado de Codex. El botón y la respuesta muestran el nombre del modelo. Claude y Grok indican el que respondió. Codex indica el modelo solicitado o el que utilizó si no se había elegido uno.

El servidor solo escucha en la dirección local del Mac, `127.0.0.1`. Úsalo solo en un ordenador personal de confianza. Otros programas en el mismo equipo pueden reproducir peticiones del navegador para leer y editar tableros. Para aprobar comandos también hay que [confirmar la identidad](#dispositivos-de-aprobación). Evita publicar el servidor mediante un proxy o túnel. Anthill trata las peticiones que pasan por `ssh -L` u otro proxy como si vinieran del propietario en el Mac servidor. Usa [Tailscale Serve](#abrir-el-servidor-desde-otro-mac) y `AFLOW_TAILNET_ORIGIN` solo para acceder desde tus propios dispositivos. Conserva los límites de acceso de las instalaciones compartidas que ya estén protegidas.

Solo el [propietario](#iniciar-sesión) puede conectar carpetas de proyectos y aprobar comandos.

Los tableros se guardan en `aflow.db`. Los archivos adjuntos y las imágenes generadas se guardan en `files` e `images`, junto a la base. Al arrancar de forma manual se usa `data` en la carpeta de la aplicación. En el inicio automático se usa `~/.local/share/agentic-flow/data`. Detén el servidor antes de copiar la carpeta completa para hacer una copia de seguridad. Los Mac añadidos guardan además [copias diarias](#copias-de-seguridad-y-restauración). Si dos servidores intentan usar la misma carpeta de datos, el segundo no arranca.

Todas las variables de inicio son opcionales.

| Variable | Uso | Valor predeterminado |
|---|---|---|
| `AFLOW_PORT` | Puerto local | `4848` |
| `AFLOW_HOST` | Dirección de escucha, solo dentro de este Mac | `127.0.0.1` |
| `AFLOW_DATA` | Carpeta de tableros y archivos | `data` en la carpeta de la aplicación |
| `AFLOW_NODE` | Ruta a Node | Detección automática |
| `AFLOW_OWNERS` | Correos de los propietarios de esta instalación, separados por comas | Orden indicado en [Iniciar sesión](#iniciar-sesión) |
| `AFLOW_LOGIN_URL` | Dirección del servicio de inicio de sesión con Google. Usa `0` para desactivarlo | `https://anthill-login.vercel.app` |
| `AFLOW_OPENCODEX_URL` | Dirección de OpenCodex. Si la indicas, se usa OpenCodex hasta que elijas otra conexión en **Ajustes** | `http://127.0.0.1:10100/v1` |
| `AFLOW_ASSISTANT_AGENT` | Agente que responde inicialmente | `codex` |
| `AFLOW_UPDATE` | Usa `0` para desactivar la búsqueda de actualizaciones | Activada |
| `AFLOW_SUBMARINE` | Usa `0` para desactivar Submarine | Activado |
| `AFLOW_SUBMARINE_TALK_MODEL` | Modelo de Submarine. Los valores que empiezan por `anthropic/` usan Claude Code. Los demás usan OpenCodex. Si lo cambias, se vuelve a pedir consentimiento | `anthropic/claude-sonnet-5-6` |
| `AFLOW_TAILNET_ORIGIN` | Origen HTTPS de Tailscale Serve para otros dispositivos, con formato `https://nombre.ts.net:puerto`. Omite el puerto si es 443. Sin `AFLOW_TAILNET_USERS`, cualquiera con acceso a la misma tailnet puede abrir y editar los tableros personales | Sin configurar |
| `AFLOW_TAILNET_USERS` | Correos de inicio de sesión de Tailscale autorizados, separados por comas | Cualquier persona de la misma tailnet |
| `AFLOW_NAME` | Nombre del servidor que se muestra en **Ejecutar en** | Nombre de este Mac |
| `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GROK_HOME` | Carpetas de datos de esos programas | Las de cada programa |

Para que Submarine use un modelo Northpole instalado por separado al finalizar el reconocimiento de una frase en coreano, configura estas variables. En los demás casos se usa el reconocimiento de macOS. El repositorio no incluye los pesos.

| Variable | Uso |
|---|---|
| `AFLOW_NORTHPOLE_DELIVERY` | Carpeta que contiene el listado de modelos. Debe estar definida para que se lean las demás variables. |
| `AFLOW_NORTHPOLE_ROOT` | Carpeta de los archivos del modelo. |
| `AFLOW_NORTHPOLE_PYTHON` | Ruta absoluta al Python que ejecuta el modelo. |
| `AFLOW_NORTHPOLE_PYTHONPATH` | Carpetas extra de módulos, separadas por `:`. Es opcional. |
| `AFLOW_NORTHPOLE_MODEL` | Modelo que se usa. El valor predeterminado es `nano`. |
| `AFLOW_NORTHPOLE_TRIAL` | SHA-256 de los pesos de una versión de prueba. Es opcional. |

Los clientes MCP usan `AFLOW_URL` para la dirección de Anthill, `AFLOW_ACTOR` para el nombre del registro, `AFLOW_EDITOR_TOKEN` para la clave de invitación en colaboración y `AFLOW_PROJECT` para la carpeta de trabajo. Configura `AFLOW_LOCALE` por separado en el cliente MCP para elegir su idioma.

Puedes abrir el mismo tablero en varias ventanas del navegador. Las demás aparecen como «Yo (otra ventana)» y los cambios se sincronizan al momento.

## Controles del lienzo
<!-- section: 화면에서 하는 일 -->

| Acción | Control |
|---|---|
| Añadir un nodo hijo | Pulsa Tab con un nodo seleccionado o al introducir su título. Cada Tab consecutivo añade un nivel. |
| Añadir un nodo al mismo nivel | Pulsa Enter con un nodo seleccionado o al introducir su título nuevo. |
| Seleccionar un nodo | Usa las flechas para elegir un nodo cercano en esa dirección. |
| Confirmar un título nuevo | Pulsa Shift+Enter. ↑ y ↓ también confirman y cambian de nodo. ← y → solo cambian de nodo en los extremos del título. |
| Escribir el título directamente | Selecciona un nodo con las flechas y escribe para sustituir el título. Pulsa Enter para confirmar o Esc para cancelar. |
| Editar un título | Haz doble clic o pulsa F2. Confirma con Enter. |
| Editar el nombre y el significado de una conexión | Haz doble clic en la conexión, selecciónala y pulsa F2, o elige **Nombrar la conexión** en el menú contextual. |
| Cancelar la edición del título | Pulsa Esc. Si el nodo ya se creó, se conserva. |
| Ordenar | Pulsa Cmd+L o **Organizar** en la barra superior. Se ordena la parte conectada de la selección o todo el tablero si no hay selección. |
| Cambiar el tipo, el agente o el formato de salida | Abre la pestaña **Propiedades** de la derecha. |
| Pedir un cambio | Selecciona un nodo o una conexión y abre **Comentarios**. |
| Ejecutar y aprobar | Abre la pestaña **Ejecutar**. |
| Seleccionar varios nodos | Arrastra con el botón izquierdo desde un espacio vacío o usa Cmd+clic. |
| Desplazar el lienzo | Arrastra con el botón central pulsado. En el trackpad, mantén pulsada la barra espaciadora mientras arrastras. |
| Deshacer o rehacer | Cmd+Z, Cmd+Y o Shift+Cmd+Z. |
| Añadir un nodo en un punto concreto | Haz doble clic en un espacio vacío o arrastra una conexión hasta allí. |
| Agrupar o desagrupar | Selecciona varios nodos y usa el menú contextual **Agrupar** (Cmd+G). Para desagrupar, pulsa Shift+Cmd+G. |
| Mover elementos dentro o fuera de un grupo | Arrástralos. Puedes anidar grupos. |
| Plegar o desplegar un grupo | Pulsa la flecha delante del título del grupo. |
| Unir ramas | En **Propiedades**, abre **¿Quién se encarga?** y elige **Unir ramas**. |
| Cambiar tema, fondo, cuadrícula, tipos de conexión y muestras | Abre **Estilo** sin seleccionar ningún elemento. |

## Modos del tablero y disposición
<!-- section: 플로우 모드와 배치 -->

- **`agentic`** representa un flujo de trabajo ejecutable. Los documentos nuevos empiezan con un inicio y un fin.
- **`concept`** organiza conceptos y relaciones. En la web puedes empezar con el título como tema o elegir un ejemplo. La API existente crea un único nodo de tema si no indicas un ejemplo. El servidor valida la estructura del documento.
- **Posiciones guardadas.** El lienzo respeta las coordenadas del documento. Los tableros antiguos con disposición `auto` conservan las posiciones de su primera apertura y las guardan con la primera edición.

## Asistente del flujo de trabajo
<!-- section: 플로우 어시스턴트 -->

Envía una explicación para obtener un borrador u ordenar los nodos y conexiones que ya dibujaste. El asistente pregunta si hay ambigüedad y propone cambios. Revisa cada propuesta y elige **Aplicar** o **Cancelar**.

El asistente puede llamar a Codex o Claude Code por CLI. El valor inicial es `codex`. Si solo está instalado Claude Code, usa `claude`. Puedes cambiarlo con `AFLOW_ASSISTANT_AGENT`. El agente, el modelo y el nivel de razonamiento guardados mediante `PUT /api/settings` se conservan al reiniciar el servidor.

Las listas de modelos se consultan en cada CLI. Codex usa `codex debug models` y Grok usa `grok models`. La consulta recibe las credenciales necesarias para la sesión y excluye la configuración personal. La lista se reutiliza durante 10 minutos. **Volver a comprobar** en **Comprobar conexiones** la actualiza.

En **Ajustes → Conexiones → Conexión de Codex**, elige **Codex CLI**, la opción predeterminada, u **OpenCodex**. OpenCodex permite seleccionar los modelos de otros proveedores que hayas conectado allí. Claude y Grok usan siempre sus propias CLI.

**Modelo predeterminado de Codex** sigue el modelo y la conexión de `config.toml`. Si ese archivo apunta a OpenCodex, se usa OpenCodex. Si una configuración o tablero anterior ya usaba un modelo de OpenCodex, esa conexión queda seleccionada al iniciar. Si OpenCodex está apagado, se responde por Codex CLI. Un paso que requiera un modelo exclusivo de OpenCodex falla de inmediato e indica la causa.

Un paso de Grok recibe herramientas para leer archivos o realizar búsquedas web. Solo carga los skills elegidos para ese paso. Quedan excluidos las reglas personales, MCP y el shell. Las imágenes adjuntas también están disponibles para los pasos de búsqueda web.

Grok CLI carece del nivel de razonamiento «Máximo». Si el modelo tampoco admite «Muy alto», se usa el nivel más alto que admite. Para cambiar la dirección de OpenCodex, usa `AFLOW_OPENCODEX_URL`. El valor inicial es `http://127.0.0.1:10100/v1`. Claude Code también ofrece [alias de modelos](https://code.claude.com/docs/en/model-config#model-aliases).

| Herramienta MCP | Acción |
|---|---|
| `assistant_wait` | Espera a que llegue una solicitud manual del chat web. |
| `assistant_pending` | Lee la solicitud pendiente y el contexto del documento. |
| `assistant_reply` | Envía una respuesta y, si corresponde, preguntas o propuestas de edición. |
| `assistant_read` | Lee la conversación y el estado de las propuestas. |

`GET /api/flows/:id/assistant` lee la conversación. Usa `POST` en la misma ruta para enviar una solicitud. Para consultar al agente o vaciar la conversación, usa la aplicación con la sesión iniciada. Una propuesta se marca como `stale` si entra en conflicto con otro cambio posterior en el mismo campo. Consulta la [API HTTP de SPEC (en inglés)](en/SPEC.md#12-http-api-prefix-api).

## Apariencia y significado
<!-- section: 모양과 의미 -->

- **Nodos.** Elige entre 11 formas: rectángulo, rectángulo redondeado, cápsula, círculo, rombo, hexágono, paralelogramo, documento, cilindro, nota y bocadillo. También puedes cambiar relleno, color y grosor del borde, sombra, ancho y formato del texto. Si dejas un valor sin elegir, se aplica el del tema.
- **Temas.** Hay 30: 10 claros, 10 oscuros y 10 basados en paletas externas. Estas son Okabe-Ito, Tableau 10, d3 Category10, ColorBrewer Set1 y Dark2, IBM Carbon, GitHub Primer, dos variantes de Solarized y Gruvbox. Puedes cambiar el color de fondo del lienzo por separado.
- **Conexiones.** Las líneas son curvas. Elige color, grosor de 1 a 8, dirección de la flecha y patrón continuo, discontinuo, de puntos, de raya y punto o de raya larga. Las personas y la IA pueden leer el campo **Significado**.
- **Tipos de conexión.** Funcionan como leyenda. Desactiva **Ruta de ejecución** en un tipo para que sus líneas sirvan solo de explicación.
- **Puertos.** Añade tantas entradas y salidas como necesites. Define para cada una el nombre, la descripción y el formato de valor como esquema JSON. En nodos de decisión o aprobación, puedes asignar condiciones a las salidas para indicar por dónde debe seguir cada resultado.
- **Interfaz.** Sigue el modo claro u oscuro de macOS. Las fuentes son Montserrat y Pretendard.

## Conectar agentes
<!-- section: 에이전트 연결 -->

Con el servidor en marcha, pulsa **Registrar** en **Ajustes → Conexiones** o en **? → Comprobar conexiones**. Se conectan a la vez las herramientas MCP y la habilidad. En Terminal, usa el siguiente comando. Si vas a conectar otro Mac, ejecútalo en el Terminal de ese Mac.

```sh
anthill setup
```

| Comando | Qué hace |
|---|---|
| `anthill setup` | Registra Codex, Claude Code y Grok Build. Usa `--host codex` para elegir un cliente, `--dry-run` para ver los cambios previstos o `--remove` para quitar el registro. |
| `anthill doctor` | Muestra el estado del servidor, los registros y las habilidades sin cambiar nada. |
| `anthill open [board-id]` | Abre la aplicación. |
| `anthill confirm open` | Abre el registro de [dispositivos de aprobación](#dispositivos-de-aprobación) durante 15 minutos. |
| `anthill version` | Muestra la versión. |

`bin/aflow-deploy` y `bin/aflow-machine join` instalan el comando `anthill` en `~/.local/bin`. También se instala al actualizar desde la aplicación a la versión 1.9.0 o posterior. Si no lo encuentras, ejecuta `bin/anthill` desde el repositorio. Se mantienen las otras configuraciones y las habilidades que hayas creado. Se sustituyen los registros de Anthill cuyo ejecutable ya no existe.

| Agente | Dónde se registra | Habilidad |
|---|---|---|
| Codex | Configuración de usuario. Por proyecto, `.codex/config.toml` si es de confianza | `~/.agents/skills/agentic-flow` |
| Claude Code | Configuración de usuario. Por proyecto, `.mcp.json` | `~/.claude/skills/agentic-flow` |
| Grok Build | Configuración de usuario | `~/.agents/skills/agentic-flow` |

Para una conexión directa, configura `./scripts/aflow-mcp` como comando stdio. `AFLOW_URL` usa por defecto `http://127.0.0.1:4848` y `AFLOW_ACTOR` usa `agent`. Ambas variables son opcionales. En un Mac añadido, el MCP registrado desde ese Mac trabaja con los tableros del servidor vinculado. Si defines `AFLOW_URL`, se usa esa dirección.

Configura `AFLOW_LOCALE` en el entorno del cliente MCP para elegir el idioma de sus mensajes y solicitudes. Los valores admitidos son `ko`, `en`, `ja`, `zh-Hans`, `zh-Hant`, `es` y `fr`. Si el valor falta o no es válido, se usa `ko`. Esta elección es independiente del idioma de la aplicación y del idioma de Terminal.

```sh
claude mcp add --scope user agentic-flow -e AFLOW_ACTOR=claude -- "$PWD/scripts/aflow-mcp"
codex mcp add agentic-flow --env AFLOW_ACTOR=codex -- "$PWD/scripts/aflow-mcp"
grok mcp add --scope user -e AFLOW_ACTOR=grok agentic-flow -- "$PWD/scripts/aflow-mcp"
```

Puedes pedirle al agente, por ejemplo:

- «Dibuja en Anthill un flujo para preparar una reunión».
- «Ejecuta el flujo de preparación de la reunión en Anthill».
- «Revisa el nodo que tengo seleccionado en la pantalla».
- «Dibújame esta estructura en Anthill».
- «Veamos este tablero juntos».
- «Ponte a la escucha para responder al chat web».

`flow_focus` lee la selección del navegador y `flow_get` consulta su contexto. Envía como comentario las propuestas que quieras revisar. Para editar directamente, usa `flow_edit`. Para escuchar el chat, selecciona la respuesta manual en la web y llama repetidamente a `assistant_wait`. Si el cliente limita la duración de las llamadas MCP, especifica un `timeout_s` inferior a ese límite.

Al iniciar una ejecución en **Ejecutar**, Anthill invoca directamente `codex exec` o `claude -p` en los pasos de agente correspondientes. El [propietario](#iniciar-sesión) debe [confirmar su identidad](#dispositivos-de-aprobación) para aprobar los comandos del ordenador. Los pasos de agente se ejecutan en un entorno aislado de solo lectura. La CLI solo recibe las variables de entorno necesarias para autenticarse.

El nodo activo y la pestaña **Ejecutar** muestran la actividad que comunica la CLI, como el razonamiento, las búsquedas web y sus términos, la lectura o la redacción. Esa información se muestra mientras dura la ejecución y no se guarda. El brillo del nodo activo se ajusta entre 0 y 200 % en **Ajustes** y se guarda en el navegador. Las animaciones usan componentes con licencia MIT. [thinking-orbs](https://libraries.dev/orbs) · [Thinking Orbs](https://21st.dev/@yogesharc/components/thinking-orbs) para el estado de conexión · [border-beam](https://libraries.dev/beam) · [metal-fx](https://libraries.dev/metal).

Por defecto, los pasos de agente quedan aislados de las instrucciones y ajustes del propietario, incluidos CLAUDE.md, AGENTS.md, los hooks y MCP. Codex usa un `CODEX_HOME` temporal con los datos de inicio de sesión y Claude Code usa `--safe-mode`. Los pasos con un skill seleccionado usan la configuración original. Si un paso de Codex no especifica el modelo, también lee `config.toml`. Los pasos de búsqueda web no pueden leer los archivos locales. Los pasos con skills no pueden abrir la web.

Sin un esquema de salida, la respuesta se estructura con conclusión, cifras clave, contenido y fuentes. El contenido admite tablas, secuencias, listas y diagramas (`packages/core/src/answer.ts`). Pulsa el resultado para abrirlo como tarjeta sobre el tablero y verlo como texto, documento o infografía. Puedes guardarlo en Word. Los documentos e infografías también se pueden guardar como HTML y PNG.

En **Propiedades → Resultado**, elige qué debe producir un paso. **Planificar** también puede elegir el tipo según tu petición.

| Resultado | Qué obtienes | Quién lo genera |
|---|---|---|
| Imagen | Hasta 12 imágenes, como fotos, ilustraciones o pinturas al óleo | Codex (imágenes GPT) o Grok Imagine |
| Tarjeta | Hasta 12 tarjetas con título y texto sobre una imagen o un fondo de color | Los mismos motores de imagen |
| Vídeo | Hasta cuatro clips de unos 6 segundos | Grok Imagine |
| Tabla | Tabla con búsqueda, ordenación y gráficos. Exportación a Excel y CSV | El modelo del paso |
| Opciones | Alternativas comparadas y una recomendación. Puedes elegir una en un paso de aprobación posterior | El modelo del paso |
| Diapositivas | Diapositivas y notas del presentador. Exportación a PPT | El modelo del paso |
| Pantalla | Una página web interactiva. Exportación a HTML | El modelo del paso |
| Archivo | Archivos de texto como código, calendarios (.ics), subtítulos, configuración o SVG. Exportación a ZIP | El modelo del paso |

De **Tabla** a **Archivo**, el modelo rellena campos definidos y Anthill los muestra y guarda (`packages/core/src/works.ts`). Cada resultado tiene una versión en texto. El paso siguiente recibe el resultado completo. Si falta un archivo o un JSON, calendario o script es inválido, Anthill lo detecta y pide una corrección una vez. Si el problema persiste, lo indica en «Comprueba lo siguiente» (`packages/server/src/flaws.ts`). Esta revisión no ejecuta el código generado.

La página web generada se ejecuta dentro de un marco con `sandbox="allow-scripts"`. La política CSP bloquea el acceso a direcciones externas. Los SVG se muestran como imágenes y las celdas de tablas se guardan como valores.

Si activas **Procesar cada elemento por separado** en **Propiedades**, un agente procesa cada elemento de la tabla o lista del paso anterior. Se procesan de 6 en 6, hasta 40 elementos, y se agrupan los resultados. Los elementos que no se pudieron procesar se identifican por nombre.

El modelo decide la escena y el motor genera la imagen (`packages/core/src/cards.ts`, `packages/server/src/images.ts`). Los archivos quedan en `images`, dentro de la carpeta de datos, en un subdirectorio de la ejecución. Puedes guardarlos como PNG, en su formato original o en un ZIP. Para usar Grok, instala Grok CLI e inicia sesión con `grok login`. El modo de privacidad de Grok impide generar vídeos. En **Ajustes** puedes cambiar el motor de imágenes predeterminado y el modelo que usan **Pulir con IA** y **Planificar**.

En los nodos de agente y de decisión mediante un modelo puedes configurar `model`, `effort` y `skills`. Para `skills`, usa los nombres que aparecen en `GET /api/skills`. Los pasos MCP manuales y los adaptadores automáticos reciben las mismas rutas de skills.

En un paso de comando (`task`), el propietario revisa la línea de comandos y [confirma su identidad](#dispositivos-de-aprobación) para aprobarla, sea quien sea el autor del paso. Si un agente modifica e inicia el flujo, los comandos esperan la aprobación. Si eliges **Permitir siempre este comando**, Anthill permite la misma línea en ejecuciones posteriores. Si cambian los valores de entrada y con ellos el comando, vuelve a pedir aprobación. Puedes revocar un permiso en **Ejecutar → Comandos permitidos siempre**. Los comandos marcados como **Acción externa (requiere aprobación)** no se pueden permitir siempre y requieren aprobación cada vez.

## Adjuntar y descargar archivos
<!-- section: 파일 넣고 받기 -->

Arrastra una foto, un documento, una tabla o un archivo de código al tablero. También puedes pegarlo o usar el botón del clip. Para adjuntarlo a un nodo, suéltalo sobre él. Los pasos conectados reciben el texto y las imágenes del archivo. Un paso de generación de imágenes puede usar las fotos conectadas directamente como referencia para las mismas personas u objetos.

| Archivo | Qué se lee |
|---|---|
| Cualquier archivo de texto | Todo el contenido, incluidas las codificaciones coreanas antiguas |
| docx, xlsx, pptx, hwp, hwpx, odt, ods, epub, doc, rtf | Texto, tablas y hasta 8 imágenes del documento |
| PDF | Texto. Si apenas contiene texto, las primeras 12 páginas como imágenes |
| Fotos, incluidas las HEIC | La imagen. En las grandes se reduce el lado mayor a 2.000 px |
| zip, tar, gz | Lista de archivos y texto de su contenido |
| SQLite, plist | Estructura de tablas y primeras 30 filas, o contenido de configuración |
| Vídeo | 8 fotogramas repartidos por el vídeo. Requiere ffmpeg |

El audio y los formatos antiguos xls y ppt quedan fuera de la lectura. Si Anthill no puede leer un archivo, indica el motivo al adjuntarlo. El límite es de 200 MB por archivo. Para procesar varios archivos uno a uno, adjúntalos al mismo nodo y activa **Procesar cada elemento por separado** en el siguiente paso.

El resultado **Archivo** también se puede guardar como documento docx, xlsx, pptx o pdf. Guardar en PDF requiere macOS.

## Usar el tablero como herramienta
<!-- section: 보드를 도구로 쓰기 -->

Un nodo de **Escribir manualmente** admite texto y los controles **Elegir**, **Escala** y **Archivo**. Los valores elegidos se convierten en texto para el siguiente paso. La pestaña **Ejecutar** reúne estas entradas en un formulario.

- **Preajustes.** Guarda los valores actuales con un nombre y vuelve a cargarlos de una vez.
- **Bloqueo y valores aleatorios.** Los valores bloqueados se conservan al aplicar un preajuste o al generar valores aleatorios.
- **Crear por separado para cada selección.** Si eliges varios valores de una entrada, puedes generar una salida por valor en paralelo.
- **Relación de aspecto.** Si el nombre de una opción es una relación como 9:16, la imagen usa ese formato.

Describe el generador o estudio que quieres usar con diferentes valores y pulsa **Planificar**. El tablero se convierte en esa herramienta. Antes de añadir la propuesta, Anthill indica qué requisitos no puede cumplir o qué resolverá de otra forma.

## Descomponer un texto largo en el tablero
<!-- section: 긴 글을 보드로 펼치기 -->

Pega un prompt largo o una especificación en **Nuevo tablero** o en el lienzo y pulsa **Convertir en estructura**. Anthill divide el texto directamente en grupos y nodos. El modelo puede añadir después ramas, nombres y relaciones. El tablero conserva el texto original aunque el modelo no responda.

- **Texto original.** Solo se divide el contenido existente. Si reúnes las partes de un tablero sin editar, recuperas el texto original carácter por carácter.
- **Con detalles.** Añade unos 280 detalles.
- **En profundidad.** Añade unos 1.400 detalles. Los nodos añadidos llevan una marca.

Si cambias o quitas un valor del nodo, el resultado se actualiza al momento. La marca ⇄ indica un valor que se puede variar. Selecciona un grupo para ver o copiar su texto combinado. Cada grupo pasa ese texto al siguiente paso como una unidad. Aunque haya 2.000 nodos, las llamadas al modelo dependen del número de pasos. Al alejarte se ven los nombres de los grupos. Pulsa uno para acercarte.

## Tipos de nodo
<!-- section: 노드 종류 -->

| Tipo | Función |
|---|---|
| `agent` | Un agente realiza el paso. La salida debe ajustarse al esquema JSON para continuar. |
| `task` | Anthill ejecuta la línea de comandos tras la aprobación de una persona. Los comandos marcados como **Acciones externas** requieren aprobación cada vez. Si falla, se pide una revisión humana antes de continuar. |
| `decision` | Elige una rama mediante una regla, por ejemplo `steps.check.output.found`, o el criterio de un agente. |
| `approval` | Una persona decide si aprobar o rechazar. |
| `gate` | Puerta lógica. OR continúa en cuanto llega una ruta de entrada. AND espera a que acaben todas las rutas activas. Se evalúa sin un paso de agente. |
| `group` | Contiene un subflujo. Las conexiones externas entran por los puertos de entrada, siguen las reglas internas y salen por los puertos de salida. Los nodos internos se sitúan respecto a la esquina superior izquierda del grupo. |
| `note` | Añade una explicación. Queda fuera de la ejecución. |
| `draft` | Nodo conceptual cuyo tema o tipo aún no está definido. Si quedan borradores en la ruta de ejecución, el flujo no puede arrancar. |

## Desarrollo
<!-- section: 개발 -->

```sh
npm test           # Pruebas de core, server, web, mcp y cli
npm run typecheck  # Comprobación de tipos en todos los paquetes
npm run dev:web    # Servidor de desarrollo de la interfaz (5173)
```

Para desarrollar la interfaz, inicia el servidor de Anthill por separado con `AFLOW_DEV_ORIGIN=http://localhost:5173`. Abre la interfaz en `http://localhost:5173`.

Consulta el [contrato técnico de Anthill (en inglés)](en/SPEC.md).

## Licencia
<!-- section: 라이선스 -->

Anthill se ofrece con la [PolyForm Strict License 1.0.0](../../LICENSE.md). Puedes consultar el código fuente, pero no es software de código abierto.

- Puedes usar Anthill con fines no comerciales, como proyectos personales, estudio e investigación. También pueden usarlo las organizaciones que indica la licencia, como centros educativos, instituciones públicas y entidades benéficas.
- No puedes modificar Anthill, crear otro software a partir de él ni distribuirlo.
- Para un uso comercial, como el trabajo de una empresa, pide permiso antes a [project820](https://github.com/project820).
- El código y las fuentes de terceros conservan sus propias licencias. `packages/web/src/thinkingOrbs.tsx` usa la licencia MIT.

Si este resumen y el texto original en inglés difieren, prevalece el original.
